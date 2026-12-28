/**
 * @fileoverview Paleobiology Database (PBDB) HTTP client + normalizer.
 *
 * One method per resource family. Taxon requests use compact vocabulary to
 * preserve each matched record's rank; an adapter restores readable fields.
 * Other requests use `vocab=pbdb` plus each tool's required `show` blocks.
 * Retry wraps the full fetch+parse
 * pipeline (degraded-upstream backoff). The normalizer coerces PBDB's mixed
 * string/number fields, computes the few derived fields (FAD/LAD windows,
 * origination/extinction sums from the diversity boundary-crosser counts), and
 * preserves absence as "unknown" — never defaulting sparse fields to 0/''.
 *
 * Design decisions grounded against the live API (paleobiodb.org/data1.2):
 *  - `environment: 'freshwater'` has no single PBDB `envtype`; it maps to the
 *    two freshwater macro-zones `lacustrine,fluvial`. `marine`/`terrestrial` are
 *    direct macro-zones.
 *  - `resolution: 'age'` maps to PBDB `time_reso=stage` (PBDB's token for the
 *    stage/age level); `period`/`epoch` pass through.
 *  - A not-found lookup returns HTTP 404 (unknown id, and an unmatched taxon
 *    name) or — on `taxa/single` only — HTTP 400 for a name that isn't a valid
 *    scientific name, each with an `errors[]` body. Both are reclassified to a
 *    clean NotFound in {@link sanitizeUpstreamError}; some 200+`errors[]` cases
 *    are caught in {@link parseEnvelope}. All surface as the caller's typed
 *    not-found. Every other endpoint reserves HTTP 400 + `errors[]` for a
 *    malformed PARAMETER, which surfaces as `InvalidParams` carrying PBDB's own
 *    rejection text, `warnings[]` first: an unknown interval or lithology value
 *    is named only in the warning, and the error alone can point at a parameter
 *    the tools never expose (`all_records`). Every other upstream failure
 *    (403/429/5xx/timeout/network) is also routed through
 *    {@link sanitizeUpstreamError}, which strips the raw
 *    upstream plumbing (statusCode/responseBody/requestId/URL) the framework
 *    would otherwise forward to the client, re-minting a same-code error with
 *    leak-free `data`.
 *  - PBDB reports a filter value it did not understand in `warnings[]` while
 *    still answering HTTP 200 — and for `lithology` it answers with the FULL
 *    UNFILTERED set. So warnings are carried out alongside the records rather
 *    than dropped: without them an ignored filter is indistinguishable from a
 *    real match, and an unmatched taxon name from a genuinely empty query.
 *  - The list searches send `rowcount`, which adds `records_found` (the true
 *    match count, independent of limit/offset) to the envelope at the cost of an
 *    upstream COUNT pass. It turns truncation from a full-page inference into a
 *    known fact and lets the tools state the exact remainder.
 *  - `taxa/list` is the exception: there `records_found` is min(limit, true_total)
 *    — always equal to the rows just returned — so `rowcount` cannot disclose a
 *    truncated child list. Measured against a taxon with 1,077 immediate children:
 *    200 at limit=200, 500 at limit=500, 1076 at limit=1076. Only a `limit=0`
 *    preflight yields the real total, and that doubles the upstream calls on every
 *    `show_children` request. The child pull therefore over-fetches ONE row and
 *    reports a boolean `children_truncated` instead — same request count, honest
 *    disclosure, and the caller pages with `childrenOffset` rather than needing an
 *    exact count.
 *  - `intervals/list` answers an unknown interval name with HTTP 200, an empty
 *    `records[]`, and a `warnings[]` note — not a 404 — so a name miss is read off
 *    the record count rather than off a thrown error, and needs no
 *    `expectedStatuses` entry. Its records carry `scale_no` but no scale name;
 *    that directory is a separate `timescales/list` call, cached per process.
 * @module services/pbdb/pbdb-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  JsonRpcErrorCode,
  McpError,
  notFound,
  serviceUnavailable,
  timeout,
} from '@cyanheads/mcp-ts-core/errors';
import {
  fetchWithTimeout,
  type RetryOptions,
  requestContextService,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { Tokenizer } from 'htmlparser2';
import { getServerConfig } from '../../config/server-config.js';
import { DiversitySummarySchema } from './diversity-summary.js';
import type {
  Collection,
  CollectionFilter,
  CollectionResult,
  DiversityBin,
  DiversityFilter,
  DiversityResult,
  EnvironmentFilter,
  Interval,
  Occurrence,
  OccurrenceFilter,
  OccurrenceSearch,
  OccurrenceSelection,
  PbdbCollectionRecord,
  PbdbDiversityRecord,
  PbdbIntervalRecord,
  PbdbOccurrenceRecord,
  PbdbReferenceName,
  PbdbReferenceRecord,
  PbdbResponse,
  PbdbSearchMeta,
  PbdbTaxonRecord,
  PbdbTimescaleRecord,
  Reference,
  ReferenceLookup,
  ReferenceName,
  Taxon,
  TaxonClassification,
  TaxonHomonym,
  TaxonLookup,
  TaxonStub,
} from './types.js';
import { PBDB_DEADLINE_MS } from './types.js';

/** PBDB `show` blocks per endpoint, grounded against the live API. */
const SHOW_BLOCKS = {
  occurrences: 'coords,loc,strat,class,paleoloc,abund,timebins,lith,env',
  taxa: 'class,app,parent,attr,common,locality,ecospace,etbasis',
  collections: 'loc,strat,lith,env,time,paleoloc',
} as const;

type CountedList = 'occs/list' | 'colls/list';

type RequestOptions = Pick<RetryOptions, 'deadlineMs' | 'maxRetries' | 'signal'> & {
  expectedStatuses?: number[];
  intervalAliasNotice?: string | undefined;
};

const HOMONYM_DEADLINE_MS = 1_500;

const EnvelopeSchema = z.object({
  errors: z.array(z.string()).optional(),
  records: z.unknown().optional(),
  records_found: z.unknown().optional(),
  summary: z.unknown().optional(),
  warnings: z.array(z.string()).optional(),
});

/**
 * Immediate children returned per `getTaxon` call. PBDB's `taxa/list` has no
 * usable total for this relation, so the page is fixed and callers walk it with
 * `childrenOffset`.
 */
export const TAXON_CHILDREN_PAGE_SIZE = 200;

/** Maximum occurrences fetched for one staged set, independent of the inline page cap. */
export const MAX_STAGED_OCCURRENCES = 50_000;

/** Map the agent-facing environment enum to PBDB `envtype` values. */
function envtypeFor(env: EnvironmentFilter): string {
  switch (env) {
    case 'freshwater':
      return 'lacustrine,fluvial';
    default:
      return env; // 'marine' | 'terrestrial' are direct macro-zones
  }
}

/**
 * Render a clade-inclusive taxon id as PBDB's prefixed `base_id` value, or
 * `undefined` when the caller filtered by name instead. PBDB rejects `base_name`
 * and `base_id` together with HTTP 400; each tool guards the pair at its boundary
 * so the agent gets a typed reason rather than the passed-through rejection.
 */
function baseIdParam(baseId: number | undefined): string | undefined {
  return baseId != null ? `txn:${baseId}` : undefined;
}

/** Keep occurrence pages, whole-set staging, localities and diversity on the same selection. */
function selectionParams(filter: OccurrenceSelection) {
  return {
    base_name: filter.baseName,
    base_id: baseIdParam(filter.baseId),
    cc: filter.country,
    state: filter.state,
    county: filter.county,
    formation: filter.formation,
    coll_match: filter.collectionName,
    lithology: filter.lithology,
    interval: filter.interval,
    max_ma: filter.maxMa,
    min_ma: filter.minMa,
    timerule: filter.timerule,
    pres: filter.preservation?.join(','),
    idqual: filter.idQuality,
    lngmin: filter.lngmin,
    lngmax: filter.lngmax,
    latmin: filter.latmin,
    latmax: filter.latmax,
    envtype: filter.environment ? envtypeFor(filter.environment) : undefined,
  };
}

/** Map the agent-facing resolution enum to PBDB `time_reso` values. */
function timeResoFor(resolution: DiversityFilter['resolution']): string {
  return resolution === 'age' ? 'stage' : resolution;
}

/** Coerce PBDB's mixed string/number numeric fields to a number, or undefined. */
function num(v: number | string | undefined | null): number | undefined {
  if (v == null || v === '') return;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/** Coerce a PBDB integer-id string to a number, or undefined. */
function intId(v: string | number | undefined): number | undefined {
  return num(v);
}

/** Build a classification object from the `class` block, dropping absent levels. */
function classificationOf(r: {
  phylum?: string | undefined;
  class?: string | undefined;
  order?: string;
  family?: string;
  genus?: string;
}): TaxonClassification {
  const c: TaxonClassification = {};
  for (const rank of ['phylum', 'class', 'order', 'family', 'genus'] as const) {
    const value = r[rank];
    if (value && value !== `NO_${rank.toUpperCase()}_SPECIFIED`) c[rank] = value;
  }
  return c;
}

export class PbdbService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  /** Lazily-filled `scale_no` → scale-name directory. See {@link PbdbService.timeScaleNames}. */
  private scaleNames?: ReadonlyMap<number, string>;

  constructor(_config: AppConfig) {
    const cfg = getServerConfig();
    this.baseUrl = cfg.pbdbBaseUrl.replace(/\/$/, '');
    this.timeoutMs = cfg.pbdbTimeoutMs;
  }

  // ── Request plumbing ───────────────────────────────────────────────────────

  /**
   * Issue a GET against a PBDB endpoint, with retry + timeout. Returns the parsed
   * records plus the envelope metadata riding alongside them (warnings, row counts).
   *
   * `expectedStatuses` lists the non-2xx statuses that are an ordinary outcome for
   * this endpoint rather than a fault — a single-record lookup answering "no such
   * record" with a 404. The framework logs those at `debug` instead of `error`
   * (the thrown, status-mapped McpError is unchanged), so an empty result stops
   * producing error-level noise.
   */
  private get<T>(
    path: CountedList,
    params: Record<string, string | number | undefined>,
    ctx: Context,
    operation: string,
    options?: RequestOptions,
  ): Promise<PbdbResponse<T, PbdbSearchMeta>>;
  private get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    ctx: Context,
    operation: string,
    options?: RequestOptions,
  ): Promise<PbdbResponse<T>>;
  private get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    ctx: Context,
    operation: string,
    { expectedStatuses = [], intervalAliasNotice, ...retry }: RequestOptions = {},
  ): Promise<PbdbResponse<T>> {
    const url = new URL(`${this.baseUrl}/${path}.json`);
    url.searchParams.set('vocab', 'pbdb');
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    // These searches expose the true total. Bind its request and validation to the same endpoints.
    const pageOffset =
      path === 'occs/list' || path === 'colls/list' ? Number(params.offset ?? 0) : undefined;
    if (pageOffset !== undefined) url.searchParams.set('rowcount', '1');

    const reqCtx = requestContextService.createRequestContext({
      operation,
      parentContext: { requestId: ctx.requestId, traceId: ctx.traceId },
    });

    return withRetry(
      async ({ signal, remainingMs }) => {
        signal.throwIfAborted();
        if (remainingMs <= 1) throw timeout('PBDB request deadline reached.', { retryable: false });
        let text: string;
        try {
          const response = await fetchWithTimeout(
            url,
            Math.min(this.timeoutMs, remainingMs),
            reqCtx,
            {
              signal,
              expectedStatuses,
            },
          );
          text = await response.text();
        } catch (err) {
          /**
           * The framework keeps the upstream body on the thrown error for local
           * classification. Map PBDB's parameter and lookup failures to domain
           * reasons and preserve transient codes for the surrounding retry.
           */
          throw sanitizeUpstreamError(err, operation, intervalAliasNotice);
        }
        return this.parseEnvelope<T>(text, operation, pageOffset);
      },
      {
        operation,
        context: reqCtx,
        baseDelayMs: 1500, // PBDB is a research DB; degraded-upstream backoff
        signal: ctx.signal,
        deadlineMs: PBDB_DEADLINE_MS,
        ...retry,
      },
    ).catch((err: unknown) => {
      if (
        ctx.signal.aborted ||
        !(err instanceof McpError) ||
        err.code !== JsonRpcErrorCode.Timeout
      ) {
        throw err;
      }
      // Classify only after retry has finished. Each surface supplies its own recovery.
      throw timeout(
        'PBDB did not respond before the request deadline.',
        {
          reason: 'time_limit_exceeded',
        },
        { cause: err },
      );
    });
  }

  /**
   * Parse a PBDB JSON envelope. PBDB also returns HTTP 200 with an `errors[]`
   * array for some not-found lookups — surface those as NotFound the caller can
   * reclassify. An HTML body means an upstream hiccup (transient).
   *
   * `errors[]` arrives INSTEAD of a result; `warnings[]` arrives ALONGSIDE one and
   * is carried with the records because PBDB may have ignored part of the query.
   */
  private parseEnvelope<T>(
    text: string,
    operation: string,
    pageOffset: number | undefined,
  ): PbdbResponse<T> {
    if (/^\s*<(!doctype\s+html|html[\s>])/i.test(text)) {
      throw serviceUnavailable(
        `PBDB returned HTML instead of JSON during ${operation} — likely a transient upstream issue.`,
      );
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (err) {
      throw serviceUnavailable(
        `PBDB returned an unparseable response during ${operation}.`,
        undefined,
        {
          cause: err,
        },
      );
    }
    const parsed = EnvelopeSchema.safeParse(json);
    if (!parsed.success) {
      throw serviceUnavailable(`PBDB returned an invalid response envelope during ${operation}.`);
    }
    const body = parsed.data;
    if (
      body.errors?.length &&
      (body.records == null || (Array.isArray(body.records) && !body.records.length))
    ) {
      // Caller-level "not found" — message carries PBDB's own text.
      throw notFound(body.errors.join('; '), { reason: 'pbdb_not_found' });
    }
    if (!Array.isArray(body.records)) {
      throw serviceUnavailable(`PBDB returned no records array during ${operation}.`);
    }

    const meta = body.warnings?.length ? { warnings: body.warnings } : {};
    const result: PbdbResponse<T> = { records: body.records, meta };
    if (body.summary !== undefined) result.summary = body.summary;
    if (pageOffset === undefined) return result;

    // PBDB can report negative records_returned past the end. Use the array for page length.
    const total = body.records_found;
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) {
      throw serviceUnavailable(`PBDB returned an invalid records_found count during ${operation}.`);
    }
    if (body.records.length === 0 && pageOffset < total) {
      throw serviceUnavailable(
        `PBDB returned an empty page at offset ${pageOffset} within ${total} reported matches during ${operation}.`,
      );
    }
    const countedResult: PbdbResponse<T, PbdbSearchMeta> = {
      ...result,
      meta: { ...meta, recordsFound: total },
    };
    return countedResult;
  }

  // ── Occurrences ─────────────────────────────────────────────────────────────

  /**
   * Search fossil occurrences. Returns the normalized page of rows plus the
   * envelope `meta` (true match count, PBDB's warnings).
   */
  searchOccurrences(filter: OccurrenceFilter, ctx: Context): Promise<OccurrenceSearch> {
    const cap = Math.min(filter.limit, getServerConfig().pbdbMaxOccurrences);
    return this.fetchOccurrences(filter, cap, filter.offset, ctx);
  }

  /** Fetch a staging set from its beginning, bounded independently of inline pagination. */
  searchOccurrenceSet(filter: OccurrenceFilter, ctx: Context): Promise<OccurrenceSearch> {
    return this.fetchOccurrences(filter, MAX_STAGED_OCCURRENCES, 0, ctx);
  }

  private async fetchOccurrences(
    filter: OccurrenceFilter,
    limit: number,
    offset: number,
    ctx: Context,
  ): Promise<OccurrenceSearch> {
    const params: Record<string, string | number | undefined> = {
      show: SHOW_BLOCKS.occurrences,
      limit,
      offset,
      ...selectionParams(filter),
      taxon_name: filter.taxonName,
      idtype: filter.identification === 'original' ? 'orig' : 'latest',
      match_name: filter.matchName,
      coll_id: filter.collectionNo,
      ref_id: filter.referenceNo,
    };
    const { records, meta } = await this.get<PbdbOccurrenceRecord>(
      'occs/list',
      params,
      ctx,
      'searchOccurrences',
      { intervalAliasNotice: filter.intervalAliasNotice },
    );
    return { rows: records.map(normalizeOccurrence), meta };
  }

  /** Fetch one occurrence by its integer id. */
  async getOccurrence(occurrenceNo: number, ctx: Context): Promise<Occurrence> {
    const { records } = await this.get<PbdbOccurrenceRecord>(
      'occs/single',
      { id: `occ:${occurrenceNo}`, show: SHOW_BLOCKS.occurrences },
      ctx,
      'getOccurrence',
      // An unknown occurrence_no is an ordinary empty result, not a fault.
      { expectedStatuses: [404] },
    );
    const rec = records[0];
    if (!rec) {
      throw notFound(`No PBDB occurrence with occurrence_no ${occurrenceNo}.`, {
        reason: 'occurrence_not_found',
        occurrence_no: occurrenceNo,
      });
    }
    return normalizeOccurrence(rec);
  }

  // ── Taxa ────────────────────────────────────────────────────────────────────

  /**
   * Resolve a taxon by name or integer id; optionally include one page of
   * immediate children ({@link TAXON_CHILDREN_PAGE_SIZE} rows from
   * `args.childrenOffset`), with `children_truncated` set when more remain.
   */
  async getTaxon(args: TaxonLookup, ctx: Context): Promise<Taxon> {
    const primary = this.getTaxonRecord(args, ctx);
    // A pattern, list, exclusion, or qualified name can match unrelated spellings.
    if (!args.name || !/^\p{L}[\p{L} -]*$/u.test(args.name.trim())) return primary;

    const stop = new AbortController();
    try {
      const [taxon, matches] = await Promise.all([
        primary,
        this.get<unknown>(
          'taxa/list',
          // Current spelling and rank per matched ID. 'accepted' would redirect synonyms.
          { match_name: args.name, rel: 'current', show: 'class,parent', vocab: 'com' },
          ctx,
          'getTaxonHomonyms',
          {
            signal: AbortSignal.any([ctx.signal, stop.signal]),
            maxRetries: 0,
            deadlineMs: HOMONYM_DEADLINE_MS,
          },
        ).catch((err: unknown) => {
          if (
            ctx.signal.aborted ||
            !(err instanceof McpError) ||
            err.code === JsonRpcErrorCode.RequestCancelled
          )
            throw err;
          return null;
        }),
      ]);
      ctx.signal.throwIfAborted();
      addHomonyms(taxon, matches);
      return taxon;
    } finally {
      // Never wait out a name check after the primary lookup fails.
      stop.abort();
    }
  }

  private async getTaxonRecord(args: TaxonLookup, ctx: Context): Promise<Taxon> {
    const deadline = Date.now() + PBDB_DEADLINE_MS;
    const idParam = args.taxonNo != null ? `txn:${args.taxonNo}` : undefined;
    const { records } = await this.get<unknown>(
      'taxa/single',
      { name: args.name, id: idParam, show: SHOW_BLOCKS.taxa, vocab: 'com' },
      ctx,
      'getTaxon',
      // `taxa/single` answers an unknown id or unmatched name with 404 and a name
      // that isn't a valid scientific name with 400 — both ordinary "no match".
      { expectedStatuses: [400, 404] },
    );
    const rec = records[0];
    if (!rec) {
      throw notFound(
        args.name != null
          ? `No PBDB taxon matched the name "${args.name}".`
          : `No PBDB taxon with taxon_no ${args.taxonNo}.`,
        { reason: 'taxon_not_found' },
      );
    }
    const taxon = normalizeTaxon(readCompactTaxon(rec));

    if (args.showChildren) {
      const offset = args.childrenOffset ?? 0;
      // Over-fetch by one row to learn whether another page exists. `rowcount`
      // cannot answer that here: on `taxa/list` PBDB reports `records_found` as
      // min(limit, true_total) — always equal to what it just returned — so the
      // only exact total comes from a second `limit=0` preflight. Asking for one
      // extra row instead keeps this to a single request; the sentinel row is
      // dropped before the page is handed back.
      const { records: rawChildren } = await this.get<unknown>(
        'taxa/list',
        {
          id: `txn:${taxon.taxon_no}`,
          rel: 'children',
          show: 'app',
          vocab: 'com',
          limit: TAXON_CHILDREN_PAGE_SIZE + 1,
          offset,
        },
        ctx,
        'getTaxonChildren',
        { deadlineMs: Math.max(0, deadline - Date.now()) },
      );
      const childRecords = rawChildren.map(readCompactTaxon);
      taxon.children = childRecords
        .filter((c) => intId(c.taxon_no) !== taxon.taxon_no)
        .slice(0, TAXON_CHILDREN_PAGE_SIZE)
        .map(normalizeTaxonStub);
      taxon.children_offset = offset;
      // Count the RAW rows, not the filtered stubs — the self-exclusion above
      // could otherwise mask a full page as a short one.
      taxon.children_truncated = childRecords.length > TAXON_CHILDREN_PAGE_SIZE;
    }
    return taxon;
  }

  // ── Diversity ────────────────────────────────────────────────────────────────

  /**
   * Compute a diversity / origination / extinction curve, binned by interval.
   *
   * Use `datainfo` for occurrence coverage. `rowcount` would only count bins.
   */
  async getDiversity(filter: DiversityFilter, ctx: Context): Promise<DiversityResult> {
    const { records, meta, summary } = await this.get<PbdbDiversityRecord>(
      'occs/diversity',
      {
        ...selectionParams(filter),
        count: filter.count,
        time_reso: timeResoFor(filter.resolution),
        datainfo: 'yes',
        recent: filter.recent ? 'yes' : undefined,
      },
      ctx,
      'getDiversity',
      { intervalAliasNotice: filter.intervalAliasNotice },
    );
    const result: DiversityResult = { bins: records.map(normalizeDiversityBin) };
    if (meta.warnings) result.warnings = meta.warnings;
    if (summary !== undefined) {
      const parsed = DiversitySummarySchema.safeParse(summary);
      if (!parsed.success) {
        throw serviceUnavailable('PBDB returned invalid diversity coverage counts.', undefined, {
          cause: parsed.error,
        });
      }
      result.summary = parsed.data;
    }
    return result;
  }

  // ── Collections ──────────────────────────────────────────────────────────────

  /** Search fossil collections (localities), paged inline. */
  async searchCollections(filter: CollectionFilter, ctx: Context): Promise<CollectionResult> {
    const cap = Math.min(filter.limit, getServerConfig().pbdbMaxOccurrences);
    const params: Record<string, string | number | undefined> = {
      show: SHOW_BLOCKS.collections,
      coll_id: filter.collectionNos?.join(','),
      ref_id: filter.referenceNo,
      ...selectionParams(filter),
      limit: cap,
      offset: filter.offset,
    };
    const { records, meta } = await this.get<PbdbCollectionRecord>(
      'colls/list',
      params,
      ctx,
      'searchCollections',
      { intervalAliasNotice: filter.intervalAliasNotice },
    );
    const collections = records.map(normalizeCollection);
    const shown = collections.length;
    const result: CollectionResult = {
      collections,
      shown,
      offset: filter.offset,
      total: meta.recordsFound,
      truncated: filter.offset + shown < meta.recordsFound,
      cap,
    };
    if (meta.warnings) result.warnings = meta.warnings;
    return result;
  }

  // ── Intervals ────────────────────────────────────────────────────────────────

  /**
   * Resolve one interval by exact name across every PBDB time scale — the
   * sub-stage and regional names (`Late Maastrichtian`, `Lancian`) that occurrence
   * and collection rows report outside the bundled PBDB international scale.
   *
   * `undefined` means PBDB has no interval by that name. Unlike the single-record
   * endpoints, `intervals/list` answers an unknown name with HTTP 200 + an empty
   * `records[]` and a `warnings[]` note, so a miss never reaches
   * {@link sanitizeUpstreamError} and needs no `expectedStatuses` entry. The match
   * is exact (case-insensitive) and returns at most one record even for a name
   * carried by several scales.
   *
   * The scale name comes from a second endpoint — `intervals/list` emits only
   * `scale_no`, and a bare number does not tell an agent it is off the
   * international scale. The 65-row directory is fetched once per process and
   * cached (scale names change on the order of never), and rides along in the
   * same `Promise.all` so a first lookup costs one round trip, not two.
   */
  async lookupInterval(name: string, ctx: Context, alias?: string): Promise<Interval | undefined> {
    const [{ records }, scaleNames] = await Promise.all([
      this.get<PbdbIntervalRecord>(
        'intervals/list',
        { name: alias ? `${name},${alias}` : name },
        ctx,
        'lookupInterval',
      ),
      this.timeScaleNames(ctx),
    ]);
    // A batched lookup may return the alias before the requested spelling.
    const exact = (value: string) =>
      records.find((row) => row.interval_name?.toLowerCase() === value.toLowerCase());
    const rec = alias ? (exact(name) ?? exact(alias)) : records[0];
    return rec ? normalizeInterval(rec, scaleNames) : undefined;
  }

  /** The `scale_no` → scale-name directory, fetched once per process. */
  private async timeScaleNames(ctx: Context): Promise<ReadonlyMap<number, string>> {
    if (this.scaleNames) return this.scaleNames;
    const { records } = await this.get<PbdbTimescaleRecord>(
      'timescales/list',
      { all_records: 1 },
      ctx,
      'listTimeScales',
    );
    const names = new Map<number, string>();
    for (const r of records) {
      const no = intId(r.scale_no);
      if (no != null && r.scale_name) names.set(no, r.scale_name);
    }
    // Only a successful fetch is cached — a failed one must not pin an empty map.
    this.scaleNames = names;
    return names;
  }

  // ── References ───────────────────────────────────────────────────────────────

  /**
   * Resolve bibliographic references by id in ONE `refs/list` request. That
   * endpoint answers a miss by omitting it (HTTP 200, no `errors[]`) and returns
   * hits in its own author order, so the result is rebuilt from the request:
   * hits in `referenceNos` order, misses in `not_found`. Callers pass distinct ids.
   */
  async getReferences(referenceNos: number[], ctx: Context): Promise<ReferenceLookup> {
    const { records } = await this.get<PbdbReferenceRecord>(
      'refs/list',
      { ref_id: referenceNos.join(','), show: 'both,authorlist' },
      ctx,
      'getReferences',
    );
    const byNo = new Map(records.map((r) => [intId(r.reference_no), r]));
    const lookup: ReferenceLookup = { references: [], not_found: [] };
    for (const no of referenceNos) {
      const rec = byNo.get(no);
      if (rec) lookup.references.push(normalizeReference(rec));
      else lookup.not_found.push(no);
    }
    return lookup;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalizers
// ─────────────────────────────────────────────────────────────────────────────

/** Normalize a raw occurrence record, preserving absence. */
export function normalizeOccurrence(r: PbdbOccurrenceRecord): Occurrence {
  const classification = classificationOf(r);
  const o: Occurrence = { occurrence_no: intId(r.occurrence_no) ?? 0 };
  if (r.abund_value != null && r.abund_value !== '') o.abund_value = String(r.abund_value);
  if (r.abund_unit) o.abund_unit = r.abund_unit;
  const collectionNo = intId(r.collection_no);
  if (collectionNo != null) o.collection_no = collectionNo;
  if (r.identified_name) o.identified_name = r.identified_name;
  if (r.identified_rank) o.identified_rank = r.identified_rank;
  const reidNo = intId(r.reid_no);
  if (reidNo != null) o.reid_no = reidNo;
  if (r.difference) o.name_status = r.difference;
  if (r.time_bins && r.time_bins !== '-') o.time_bins = r.time_bins;
  assignDepositionalSetting(o, r);
  if (r.accepted_name) o.accepted_name = r.accepted_name;
  if (r.accepted_rank) o.accepted_rank = r.accepted_rank;
  const acceptedNo = intId(r.accepted_no);
  if (acceptedNo != null) o.accepted_no = acceptedNo;
  if (r.early_interval) o.early_interval = r.early_interval;
  if (r.late_interval) o.late_interval = r.late_interval;
  const maxMa = num(r.max_ma);
  if (maxMa != null) o.max_ma = maxMa;
  const minMa = num(r.min_ma);
  if (minMa != null) o.min_ma = minMa;
  const lng = num(r.lng);
  if (lng != null) o.lng = lng;
  const lat = num(r.lat);
  if (lat != null) o.lat = lat;
  const paleolng = num(r.paleolng);
  if (paleolng != null) o.paleolng = paleolng;
  const paleolat = num(r.paleolat);
  if (paleolat != null) o.paleolat = paleolat;
  if (r.paleomodel) o.paleomodel = r.paleomodel;
  if (r.geoplate) o.geoplate = r.geoplate;
  if (r.formation) o.formation = r.formation;
  if (r.geological_group) o.geological_group = r.geological_group;
  if (r.member) o.member = r.member;
  if (r.cc) o.cc = r.cc;
  if (r.state) o.state = r.state;
  if (r.county) o.county = r.county;
  if (Object.keys(classification).length > 0) o.classification = classification;
  const refNo = intId(r.reference_no);
  if (refNo != null) o.reference_no = refNo;
  return o;
}

/** Each compact ecospace field has its own basis in the corresponding b-suffixed field. */
const ECOLOGY_TRAITS = [
  ['jev', 'environment'],
  ['jmo', 'motility'],
  ['jlh', 'life_habit'],
  ['jvs', 'vision'],
  ['jdt', 'diet'],
  ['jre', 'reproduction'],
  ['jon', 'ontogeny'],
] as const;

/** Compact taxon vocabulary preserves own rank on both by-id and child lookups. */
const CompactTaxonSchema = z.object({
  oid: z.string().regex(/^txn:\d+$/),
  rnk: z.union([z.number(), z.string()]),
  nam: z.string(),
  att: z.string().nullish(),
  nm2: z.string().nullish(),
  tlo: z
    .string()
    .regex(/^col:[1-9][0-9]*$/)
    .transform((id) => Number(id.slice(4)))
    .pipe(z.number().int().positive())
    .optional()
    .catch(undefined),
  jev: z.string().nullish(),
  jevb: z.string().nullish(),
  jmo: z.string().nullish(),
  jmob: z.string().nullish(),
  jlh: z.string().nullish(),
  jlhb: z.string().nullish(),
  jvs: z.string().nullish(),
  jvsb: z.string().nullish(),
  jdt: z.string().nullish(),
  jdtb: z.string().nullish(),
  jre: z.string().nullish(),
  jreb: z.string().nullish(),
  jon: z.string().nullish(),
  jonb: z.string().nullish(),
  acc: z
    .string()
    .regex(/^txn:\d+$/)
    .optional(),
  acr: z.union([z.number(), z.string()]).optional(),
  acn: z.string().optional(),
  rid: z
    .string()
    .regex(/^ref:[1-9][0-9]*$/)
    .optional()
    .catch(undefined),
  tdf: z.string().optional(),
  ext: z.string().optional(),
  noc: z.union([z.number(), z.string()]).optional(),
  par: z
    .string()
    .regex(/^txn:\d+$/)
    .optional(),
  prl: z.string().optional(),
  phl: z.string().optional(),
  cll: z.string().optional(),
  odl: z.string().optional(),
  fml: z.string().optional(),
  gnl: z.string().optional(),
  fea: z.number().optional(),
  fla: z.number().optional(),
  lea: z.number().optional(),
  lla: z.number().optional(),
  tei: z.string().optional(),
  tli: z.string().optional(),
});

/** PBDB's published rank codes: data1.2/general/taxon_ranks_doc.html. */
const COMPACT_RANKS = new Map<number, string>([
  [2, 'subspecies'],
  [3, 'species'],
  [4, 'subgenus'],
  [5, 'genus'],
  [6, 'subtribe'],
  [7, 'tribe'],
  [8, 'subfamily'],
  [9, 'family'],
  [10, 'superfamily'],
  [11, 'infraorder'],
  [12, 'suborder'],
  [13, 'order'],
  [14, 'superorder'],
  [15, 'infraclass'],
  [16, 'subclass'],
  [17, 'class'],
  [18, 'superclass'],
  [19, 'subphylum'],
  [20, 'phylum'],
  [21, 'superphylum'],
  [22, 'subkingdom'],
  [23, 'kingdom'],
  [25, 'unranked clade'],
  [26, 'informal'],
]);

/** Compact responses use numeric rank codes or open-ended readable rank names. */
function compactRank(rank: number | string): string | undefined {
  const code = Number(rank);
  return typeof rank === 'string' && Number.isNaN(code) ? rank : COMPACT_RANKS.get(code);
}

/** Translate compact fields once at the API boundary; omitted accepted fields mean own identity. */
function readCompactTaxon(raw: unknown): PbdbTaxonRecord {
  const parsed = CompactTaxonSchema.safeParse(raw);
  if (!parsed.success)
    throw serviceUnavailable('PBDB returned a taxon without a valid identity or rank.', undefined, {
      cause: parsed.error,
    });
  const r = parsed.data;
  if (r.acc != null && r.acc !== r.oid && (r.acn == null || r.acr == null)) {
    throw serviceUnavailable('PBDB returned a redirected taxon without its accepted identity.');
  }
  const ownRank = compactRank(r.rnk);
  if (!ownRank) throw serviceUnavailable('PBDB returned an unrecognized matched taxon rank.');
  const acceptedRank = r.acr == null ? ownRank : compactRank(r.acr);
  if (!acceptedRank) throw serviceUnavailable('PBDB returned an unrecognized accepted taxon rank.');
  const record: PbdbTaxonRecord = {
    taxon_no: r.oid.slice(4),
    taxon_name: r.nam,
    taxon_rank: ownRank,
    accepted_no: (r.acc ?? r.oid).slice(4),
    accepted_name: r.acn ?? r.nam,
    accepted_rank: acceptedRank,
  };
  if (r.att) record.authority = r.att;
  if (r.nm2) record.common_name = r.nm2;
  if (r.tlo != null) record.type_collection_no = r.tlo;
  for (const [key, trait] of ECOLOGY_TRAITS) {
    const value = r[key];
    if (!value) continue;
    const basis = r[`${key}b`];
    record.ecology ??= [];
    record.ecology.push({
      trait,
      value,
      ...(basis && basis !== r.nam && { inherited_from: basis }),
    });
  }
  if (r.ext === '0' || r.ext === '1') record.is_extant = r.ext === '1' ? 'extant' : 'extinct';
  if (r.tdf != null) record.difference = r.tdf;
  if (r.rid != null) record.reference_no = r.rid.slice(4);
  if (r.noc != null) record.n_occs = r.noc;
  if (r.par != null) record.parent_no = r.par.slice(4);
  if (r.prl != null) record.parent_name = r.prl;
  if (r.phl != null) record.phylum = r.phl;
  if (r.cll != null) record.class = r.cll;
  if (r.odl != null) record.order = r.odl;
  if (r.fml != null) record.family = r.fml;
  if (r.gnl != null) record.genus = r.gnl;
  if (r.fea != null) record.firstapp_max_ma = r.fea;
  if (r.fla != null) record.firstapp_min_ma = r.fla;
  if (r.lea != null) record.lastapp_max_ma = r.lea;
  if (r.lla != null) record.lastapp_min_ma = r.lla;
  if (r.tei != null) record.early_interval = r.tei;
  if (r.tli != null) record.late_interval = r.tli;
  return record;
}

/** Name matches need only their own identity, even when the accepted record differs. */
const CompactMatchSchema = CompactTaxonSchema.pick({
  par: true,
  phl: true,
  cll: true,
  noc: true,
}).extend({
  oid: CompactTaxonSchema.shape.oid
    .transform((oid) => Number(oid.slice(4)))
    .pipe(z.number().int().positive()),
  nam: CompactTaxonSchema.shape.nam.min(1),
  rnk: CompactTaxonSchema.shape.rnk.transform(compactRank).pipe(z.string().min(1)),
});

function addHomonyms(taxon: Taxon, matches: PbdbResponse<unknown> | null): void {
  if (!matches || matches.meta.warnings?.length) taxon.homonymCheckIncomplete = true;
  if (!matches) return;
  const rows = new Map<number, z.infer<typeof CompactMatchSchema>>();
  for (const raw of matches.records) {
    const parsed = CompactMatchSchema.safeParse(raw);
    if (!parsed.success) {
      taxon.homonymCheckIncomplete = true;
      continue;
    }
    rows.set(parsed.data.oid, parsed.data);
  }
  if (!rows.has(taxon.taxon_no)) taxon.homonymCheckIncomplete = true;
  for (const [id, row] of rows) {
    if (id === taxon.taxon_no) continue;
    // A genus and its own subgenus can both match (Ficus and Ficus (Ficus)).
    // A subgenus under a different genus is a distinct option (Marginifera (Arenaria)).
    const parent = row.par && Number(row.par.slice(4));
    if (row.rnk === 'subgenus' && parent && (parent === taxon.taxon_no || rows.has(parent)))
      continue;
    const match: TaxonHomonym = { taxon_no: id, name: row.nam, rank: row.rnk };
    const classification = classificationOf({ phylum: row.phl, class: row.cll });
    if (classification.phylum) match.phylum = classification.phylum;
    if (classification.class) match.class = classification.class;
    const count = num(row.noc);
    if (count != null) match.occurrence_count = count;
    taxon.homonyms ??= [];
    taxon.homonyms.push(match);
  }
}

/** Normalize a raw taxon record into a full Taxon (range + classification). */
export function normalizeTaxon(r: PbdbTaxonRecord): Taxon {
  const t: Taxon = {
    taxon_no: intId(r.taxon_no) ?? 0,
    classification: classificationOf(r),
    range: {
      first_appearance: appearanceWindow(r.firstapp_max_ma, r.firstapp_min_ma, r.early_interval),
      last_appearance: appearanceWindow(r.lastapp_max_ma, r.lastapp_min_ma, r.late_interval),
    },
  };
  if (r.is_extant === 'extant' || r.is_extant === 'extinct') t.extant = r.is_extant === 'extant';
  if (r.accepted_name) t.accepted_name = r.accepted_name;
  const acceptedNo = intId(r.accepted_no);
  if (acceptedNo != null) t.accepted_no = acceptedNo;
  if (r.taxon_name) t.name = r.taxon_name;
  if (r.authority) t.authority = r.authority;
  if (r.common_name) t.common_name = r.common_name;
  if (r.type_collection_no != null) t.type_collection_no = r.type_collection_no;
  if (r.ecology?.length) t.ecology = r.ecology;
  if (r.accepted_rank) t.accepted_rank = r.accepted_rank;
  if (r.difference) t.status = r.difference;
  const referenceNo = intId(r.reference_no);
  if (referenceNo != null && Number.isSafeInteger(referenceNo) && referenceNo > 0) {
    t.reference_no = referenceNo;
  }
  // An accepted rank describes the matched record only when the identities agree.
  const rank =
    r.taxon_rank || (acceptedNo == null || acceptedNo === t.taxon_no ? r.accepted_rank : undefined);
  if (rank) t.rank = rank;
  const parentNo = intId(r.parent_no);
  if (parentNo != null) t.parent_no = parentNo;
  if (r.parent_name) t.parent_name = r.parent_name;
  const occCount = num(r.n_occs);
  if (occCount != null) t.occurrence_count = occCount;
  return t;
}

/** Build a FAD/LAD window, dropping it to empty when no data. */
function appearanceWindow(
  maxMa: number | undefined,
  minMa: number | undefined,
  interval: string | undefined,
): Taxon['range']['first_appearance'] {
  const w: Taxon['range']['first_appearance'] = {};
  const mx = num(maxMa);
  if (mx != null) w.max_ma = mx;
  const mn = num(minMa);
  if (mn != null) w.min_ma = mn;
  if (interval) w.interval = interval;
  return w;
}

/** Normalize a child-taxon stub from a `taxa/list` row. */
export function normalizeTaxonStub(r: PbdbTaxonRecord): TaxonStub {
  const s: TaxonStub = { taxon_no: intId(r.taxon_no) ?? 0 };
  if (r.taxon_name) s.name = r.taxon_name;
  if (r.taxon_rank) s.rank = r.taxon_rank;
  if (r.accepted_name) s.accepted_name = r.accepted_name;
  const acceptedNo = intId(r.accepted_no);
  if (acceptedNo != null) s.accepted_no = acceptedNo;
  if (r.accepted_rank) s.accepted_rank = r.accepted_rank;
  if (r.difference) s.status = r.difference;
  const occCount = num(r.n_occs);
  if (occCount != null) s.occurrence_count = occCount;
  // PBDB flags synonyms via `difference` + an accepted_name that differs from the row name.
  if (
    (r.difference === 'subjective synonym of' || r.difference === 'objective synonym of') &&
    r.accepted_name &&
    r.accepted_name !== r.taxon_name
  ) {
    s.synonym_of = r.accepted_name;
  }
  return s;
}

/**
 * Normalize a diversity bin. Originations = first-occurrence-in-bin taxa
 * (`X_Ft` survivors + `X_FL` singletons); extinctions = last-occurrence-in-bin
 * taxa (`X_bL` enterers + `X_FL` singletons). This is the standard PBDB
 * boundary-crosser → origination/extinction computation.
 */
export function normalizeDiversityBin(r: PbdbDiversityRecord): DiversityBin {
  const xFt = num(r.X_Ft);
  const xBl = num(r.X_bL);
  const xFl = num(r.X_FL);
  const xBt = num(r.X_bt) ?? 0;
  const interval = r.interval_name;
  const maxMa = num(r.max_ma);
  const minMa = num(r.min_ma);
  // PBDB labels every diversity bin with its interval name and Ma boundaries; a
  // bin missing any of them is an unusable record — fail loud rather than emit a
  // temporally-anonymous bin the output schema now declares always present.
  if (!interval || maxMa == null || minMa == null) {
    throw serviceUnavailable(
      'PBDB returned a diversity bin without its interval name or Ma boundaries.',
    );
  }
  const bin: DiversityBin = {
    interval,
    max_ma: maxMa,
    min_ma: minMa,
    sampled_in_bin: num(r.sampled_in_bin) ?? 0,
    implied: num(r.implied_in_bin) ?? 0,
    originations: (xFt ?? 0) + (xFl ?? 0),
    extinctions: (xBl ?? 0) + (xFl ?? 0),
    range_through: xBt,
    n_occurrences: num(r.n_occs) ?? 0,
  };
  // Only the legacy totals treat missing counts as zero.
  if (xFl !== undefined) bin.singletons = xFl;
  if (xFt !== undefined) bin.first_through = xFt;
  if (xBl !== undefined) bin.bottom_last = xBl;
  return bin;
}

/**
 * Normalize a raw interval record. PBDB's `b_age`/`t_age` are the older/younger
 * boundaries and map to the domain's `max_ma`/`min_ma`. A record missing its id,
 * name, rank, or either boundary is unusable — the whole point of the lookup is
 * the name↔Ma translation — so it fails loud rather than emit a half-interval.
 */
export function normalizeInterval(
  r: PbdbIntervalRecord,
  scaleNames: ReadonlyMap<number, string>,
): Interval {
  const intervalNo = intId(r.interval_no);
  const maxMa = num(r.b_age);
  const minMa = num(r.t_age);
  if (intervalNo == null || !r.interval_name || !r.type || maxMa == null || minMa == null) {
    throw serviceUnavailable(
      'PBDB returned an interval without its id, name, rank, or Ma boundaries.',
    );
  }
  const iv: Interval = {
    interval_no: intervalNo,
    name: r.interval_name,
    level: r.type,
    max_ma: maxMa,
    min_ma: minMa,
  };
  const parentNo = intId(r.parent_no);
  if (parentNo != null) iv.parent_no = parentNo;
  if (r.color) iv.color = r.color;
  const scaleNo = intId(r.scale_no);
  const scale = scaleNo != null ? scaleNames.get(scaleNo) : undefined;
  if (scale) iv.scale = scale;
  return iv;
}

/** Normalize a raw collection record, preserving absence. */
export function normalizeCollection(r: PbdbCollectionRecord): Collection {
  const c: Collection = { collection_no: intId(r.collection_no) ?? 0 };
  if (r.collection_name) c.collection_name = r.collection_name;
  if (r.collection_aka) c.collection_aka = r.collection_aka;
  const lng = num(r.lng);
  if (lng != null) c.lng = lng;
  const lat = num(r.lat);
  if (lat != null) c.lat = lat;
  const paleolng = num(r.paleolng);
  if (paleolng != null) c.paleolng = paleolng;
  const paleolat = num(r.paleolat);
  if (paleolat != null) c.paleolat = paleolat;
  if (r.paleomodel) c.paleomodel = r.paleomodel;
  if (r.early_interval) c.early_interval = r.early_interval;
  if (r.late_interval) c.late_interval = r.late_interval;
  const maxMa = num(r.max_ma);
  if (maxMa != null) c.max_ma = maxMa;
  const minMa = num(r.min_ma);
  if (minMa != null) c.min_ma = minMa;
  if (r.formation) c.formation = r.formation;
  if (r.geological_group) c.geological_group = r.geological_group;
  if (r.member) c.member = r.member;
  assignDepositionalSetting(c, r);
  const lithDesc = unquote(r.lithdescript);
  if (lithDesc) {
    const description = htmlText(lithDesc, 'paragraphs');
    if (description) c.lithology_description = description;
  }
  if (r.cc) c.cc = r.cc;
  if (r.state) c.state = r.state;
  if (r.county) c.county = r.county;
  const nOccs = num(r.n_occs);
  if (nOccs != null) c.n_occs = nOccs;
  const refNo = intId(r.reference_no);
  if (refNo != null) c.reference_no = refNo;
  return c;
}

/** PBDB may supply the second rock type independently of the first. */
function assignDepositionalSetting(
  row: Occurrence | Collection,
  record: PbdbOccurrenceRecord | PbdbCollectionRecord,
): void {
  const lithology = unquote(record.lithology1);
  if (lithology) row.lithology = lithology;
  const secondary = unquote(record.lithology2);
  if (secondary) row.secondary_lithology = secondary;
  const environment = unquote(record.environment);
  if (environment) row.environment = environment;
}

/**
 * Normalize a raw `refs/list` record to a {@link Reference}. Citation, title and
 * publication HTML become text once; CR/LF remain intact, and years and
 * pages stay strings. A record without its id or formatted citation is unusable —
 * the citation is the point of the lookup — so it fails loud.
 */
export function normalizeReference(r: PbdbReferenceRecord): Reference {
  const referenceNo = intId(r.reference_no);
  if (referenceNo == null || !r.formatted) {
    throw serviceUnavailable('PBDB returned a reference without its id or formatted citation.');
  }
  const ref: Reference = { reference_no: referenceNo, citation: htmlText(r.formatted) };
  if (r.publication_type) ref.publication_type = r.publication_type;
  if (r.reftitle) ref.title = htmlText(r.reftitle);
  if (r.pubyr) ref.year = r.pubyr;
  const authors = referenceNames(r.author);
  if (authors) ref.authors = authors;
  const editors = referenceNames(r.editors);
  if (editors) ref.editors = editors;
  if (r.pubtitle) ref.publication = htmlText(r.pubtitle);
  if (r.pubvol) ref.volume = r.pubvol;
  if (r.pubno) ref.issue = r.pubno;
  if (r.firstpage) ref.first_page = r.firstpage;
  if (r.lastpage) ref.last_page = r.lastpage;
  if (r.publisher) ref.publisher = r.publisher;
  if (r.language) ref.language = r.language;
  if (r.doi) ref.doi = r.doi;
  return ref;
}

/** Decode HTML text events once, with optional paragraph layout for free text. */
function htmlText(html: string, layout: 'inline' | 'paragraphs' = 'inline'): string {
  const chunks: string[] = [];
  let paragraphBoundary = false;
  const beginParagraph = () => {
    if (!paragraphBoundary) return;
    if (chunks.length > 0) chunks.push('\n\n');
    paragraphBoundary = false;
  };
  const append = (text: string) => {
    if (paragraphBoundary && !text.trim()) return;
    beginParagraph();
    chunks.push(text);
  };
  // Only lexical text is needed; tree construction would add nesting-dependent work.
  const tokenizer = new Tokenizer(
    { decodeEntities: true },
    {
      ontext: (start, end) => {
        append(html.slice(start, end));
      },
      ontextentity: (codepoint) => {
        append(String.fromCodePoint(codepoint));
      },
      onattribdata() {},
      onattribentity() {},
      onattribend() {},
      onattribname() {},
      oncdata() {},
      onclosetag(start, end) {
        if (layout === 'paragraphs' && html.slice(start, end).toLowerCase() === 'p') {
          paragraphBoundary = true;
        }
      },
      oncomment() {},
      ondeclaration() {},
      onend() {},
      onopentagend() {},
      onopentagname(start, end) {
        if (layout === 'paragraphs') {
          const tag = html.slice(start, end).toLowerCase();
          if (tag === 'p') paragraphBoundary = true;
          if (tag === 'br') {
            beginParagraph();
            chunks.push('\n');
          }
        }
      },
      onprocessinginstruction() {},
      onselfclosingtag() {},
    },
  );
  tokenizer.write(html);
  tokenizer.end();
  return chunks.join('');
}

/** Map PBDB's authorlist entries to names, dropping nameless ones; `undefined` when none remain. */
function referenceNames(list: PbdbReferenceName[] | undefined): ReferenceName[] | undefined {
  if (!Array.isArray(list)) return;
  const names: ReferenceName[] = [];
  for (const { firstname, lastname } of list) {
    const name: ReferenceName = {};
    if (firstname) name.first_name = firstname;
    if (lastname) name.last_name = lastname;
    if (firstname || lastname) names.push(name);
  }
  return names.length > 0 ? names : undefined;
}

/**
 * Strip the double quotes PBDB sometimes wraps a whole free-text field in. A
 * value with interior quotes (`"a" (Author 1979) "b"`) is not wrapped, so it is
 * kept as written.
 */
function unquote(s: string | undefined): string | undefined {
  if (!s) return;
  const trimmed = s.trim();
  const inner = /^"+([^"]*)"+$/.exec(trimmed)?.[1];
  return (inner ?? trimmed).trim() || undefined;
}

/** Human-facing label for a sanitized upstream failure, keyed by error code. */
function upstreamConditionFor(code: JsonRpcErrorCode): string {
  switch (code) {
    case JsonRpcErrorCode.RequestCancelled:
      return 'request was cancelled';
    case JsonRpcErrorCode.Timeout:
      return 'timed out';
    case JsonRpcErrorCode.RateLimited:
      return 'is rate-limiting requests';
    case JsonRpcErrorCode.Forbidden:
    case JsonRpcErrorCode.Unauthorized:
      return 'refused the request';
    default:
      return 'is unavailable';
  }
}

/**
 * Operations whose PBDB endpoint answers an unmatched lookup with HTTP 400 +
 * `errors[]` rather than a 404. Only `taxa/single` does this, and only for a name
 * that fails PBDB's scientific-name pattern (`Invalid taxon name '…'`); every
 * other endpoint reserves 400 for a malformed PARAMETER, so a 400 there is a
 * parameter error and must never masquerade as a missing record.
 */
const OPERATIONS_WITH_NOT_FOUND_400 = new Set(['getTaxon']);

/**
 * Sanitize an error thrown by {@link fetchWithTimeout} into a clean, typed domain
 * error that leaks none of the raw upstream plumbing.
 *
 * Detection is STRUCTURAL — `err instanceof McpError` + its `.code`/`.data`, never
 * a string match on the message. Three outcomes:
 *  - PBDB not-found: a `NotFound`-coded error (HTTP 404 → unknown id or unmatched
 *    name), or a parameter rejection on one of {@link OPERATIONS_WITH_NOT_FOUND_400}
 *    → a clean {@link notFound} the caller remaps to its typed contract reason.
 *    PBDB's own error text is preserved in the message; the raw `data`
 *    (statusCode/statusText/responseBody/requestId) is dropped, replaced by
 *    `{ reason: 'pbdb_not_found' }`.
 *  - PBDB parameter rejection anywhere else: an `InvalidParams` McpError carrying
 *    PBDB's own rejection text — its `warnings[]` (which name the value it could
 *    not use) ahead of its `errors[]` — so a malformed filter reads as a bad
 *    parameter instead of "no match" or "upstream unavailable". The tool boundary
 *    guards catch the structural mistakes; an unknown interval or lithology value
 *    still reaches PBDB and lands here.
 *  - Anything else (403/429/5xx/timeout/network): a freshly-minted McpError of the
 *    SAME code (so withRetry's transient classification is preserved) with a
 *    generic, operation-scoped message. Preserve only the operation and the
 *    retry delay in seconds. The original is attached as `cause`
 *    for server-side logging, never serialized to the client.
 *
 * A non-McpError (not expected from fetchWithTimeout) bubbles unchanged — the
 * framework classifies it to code+message only, with no `data` to leak.
 */
function sanitizeUpstreamError(
  err: unknown,
  operation: string,
  intervalAliasNotice?: string,
): unknown {
  if (!(err instanceof McpError)) return err;

  if (err.code === JsonRpcErrorCode.NotFound) {
    return notFound(pbdbNotFoundMessage(err, operation), { reason: 'pbdb_not_found' });
  }

  if (isPbdbParameterRejection(err)) {
    if (OPERATIONS_WITH_NOT_FOUND_400.has(operation)) {
      return notFound(pbdbNotFoundMessage(err, operation), { reason: 'pbdb_not_found' });
    }
    // The warnings lead: on a rejection they are what names the bad value
    // ("Unknown interval 'Foobarian'"), while errors[] can name only a
    // consequence of it ("You must specify 'all_records'…").
    const reasons = [...pbdbBodyStrings(err, 'warnings'), ...pbdbBodyStrings(err, 'errors')];
    if (intervalAliasNotice) reasons.push(intervalAliasNotice);
    return new McpError(
      JsonRpcErrorCode.InvalidParams,
      `PBDB rejected the ${operation} query: ${reasons.join('; ')}`,
      { operation, reason: 'pbdb_invalid_parameter' },
      { cause: err },
    );
  }

  return new McpError(
    err.code,
    `PBDB ${upstreamConditionFor(err.code)} during ${operation}.`,
    {
      operation,
      ...(typeof err.data?.retryAfter === 'number' && { retryAfter: err.data.retryAfter }),
    },
    { cause: err },
  );
}

/**
 * True when a 400-class McpError's captured `responseBody` is a PBDB JSON body
 * carrying a non-empty `errors[]` array — PBDB's signal that it refused the
 * query as written. Structural: gated on the `InvalidParams`/`ValidationError`
 * codes the framework maps HTTP 400/422 to, then parses the body. What that
 * rejection MEANS is endpoint-specific; {@link sanitizeUpstreamError} decides.
 */
function isPbdbParameterRejection(err: McpError): boolean {
  if (
    err.code !== JsonRpcErrorCode.InvalidParams &&
    err.code !== JsonRpcErrorCode.ValidationError
  ) {
    return false;
  }
  return pbdbBodyStrings(err, 'errors').length > 0;
}

/** The not-found message: PBDB's own error text when present, else a generic one. */
function pbdbNotFoundMessage(err: McpError, operation: string): string {
  const errors = pbdbBodyStrings(err, 'errors');
  return errors.length > 0 ? errors.join('; ') : `PBDB found no match during ${operation}.`;
}

/**
 * Extract PBDB's `errors[]` or `warnings[]` strings from a captured
 * `data.responseBody`, or `[]`.
 */
function pbdbBodyStrings(err: McpError, key: 'errors' | 'warnings'): string[] {
  const responseBody = (err.data as { responseBody?: unknown } | undefined)?.responseBody;
  if (typeof responseBody !== 'string') return [];
  try {
    const list = (JSON.parse(responseBody) as Record<string, unknown>)[key];
    return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * True when `err` is a NotFound McpError — what every PBDB service method throws
 * for a missing record (directly or via reclassified 4xx). Tools/resources use
 * it to remap the generic NotFound onto their own typed contract reason.
 */
export function isNotFoundError(err: unknown): err is McpError {
  return err instanceof McpError && err.code === JsonRpcErrorCode.NotFound;
}

// ─────────────────────────────────────────────────────────────────────────────
// Init / accessor
// ─────────────────────────────────────────────────────────────────────────────

let _service: PbdbService | undefined;

/** Initialize the PBDB service. Call in setup(). */
export function initPbdbService(config: AppConfig): void {
  _service = new PbdbService(config);
}

/** Resolve the PBDB service; throws if not initialized. */
export function getPbdbService(): PbdbService {
  if (!_service) {
    throw new Error('PbdbService not initialized — call initPbdbService() in setup()');
  }
  return _service;
}
