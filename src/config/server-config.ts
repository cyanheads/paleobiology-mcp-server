/**
 * @fileoverview Server-specific configuration for paleobiology-mcp-server.
 * Domain env vars for the Paleobiology Database (PBDB) client and the opt-in
 * dataframe-drop tool. Lazy-parsed (fully, in setup()) and kept separate from
 * the framework's core config.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { normalizeEnv, parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  pbdbBaseUrl: z
    .string()
    .url()
    .default('https://paleobiodb.org/data1.2')
    .describe('Base URL for the PBDB REST API (no trailing slash).'),
  pbdbTimeoutMs: z.coerce
    .number()
    .int()
    .positive()
    .default(30_000)
    .describe('Per-attempt timeout in milliseconds within the shared PBDB deadline.'),
  pbdbMaxOccurrences: z.coerce
    .number()
    .int()
    .positive()
    .default(1000)
    .describe(
      'Deployment cap on inline occurrence or collection page rows, up to 10,000. Separate occurrence-set staging is bounded at 50,000 rows independently of this page cap.',
    ),
  pbdbOceanCodes: z
    .stringbool()
    .default(true)
    .describe('Accept PBDB ocean codes O1–O7 in country filters.'),
  pbdbClampLimits: z
    .stringbool()
    .default(true)
    .describe(
      'Serve requests above 10,000 rows at the effective cap. Disable to reject those requests at input validation.',
    ),
  dataframeDropEnabled: z
    .stringbool()
    .default(false)
    .describe(
      'When true, enables paleobiology_dataframe_drop (DataCanvas must also be on). Off by default.',
    ),
});

export type ServerConfig = z.infer<typeof ServerConfigSchema>;

const ENV_MAP = {
  pbdbBaseUrl: 'PBDB_BASE_URL',
  pbdbTimeoutMs: 'PBDB_TIMEOUT_MS',
  pbdbMaxOccurrences: 'PBDB_MAX_OCCURRENCES',
  pbdbClampLimits: 'PBDB_CLAMP_LIMITS',
  pbdbOceanCodes: 'PBDB_OCEAN_CODES',
  dataframeDropEnabled: 'PALEOBIOLOGY_DATAFRAME_DROP_ENABLED',
} as const;

let _config: ServerConfig | undefined;

/**
 * Lazily parse and memoize the server config from the environment.
 * Env var names are surfaced in validation errors via {@link parseEnvConfig}.
 * Called in setup(), so an invalid value fails startup behind the banner.
 */
export function getServerConfig(): ServerConfig {
  _config ??= parseEnvConfig(ServerConfigSchema, ENV_MAP);
  return _config;
}

/**
 * Read only the dataframe-drop flag, for the tool barrel's module-load gate.
 * Never throws and parses no other field, so a bad value elsewhere cannot
 * crash the import. A flag value its schema rejects reads as off here; the
 * full {@link getServerConfig} parse in setup() then reports it.
 */
export function isDataframeDropEnabled(): boolean {
  const parsed = ServerConfigSchema.pick({ dataframeDropEnabled: true }).safeParse(
    normalizeEnv({ dataframeDropEnabled: process.env[ENV_MAP.dataframeDropEnabled] }),
  );
  return parsed.success && parsed.data.dataframeDropEnabled;
}

/** Read the limit mode while building tool schemas. Invalid values fail in setup. */
export function arePbdbClampLimitsEnabled(): boolean {
  const parsed = ServerConfigSchema.pick({ pbdbClampLimits: true }).safeParse(
    normalizeEnv({ pbdbClampLimits: process.env[ENV_MAP.pbdbClampLimits] }),
  );
  return parsed.success && parsed.data.pbdbClampLimits;
}

/** Only this setting is needed when constructing the country input schema. */
export function arePbdbOceanCodesEnabled(): boolean {
  const parsed = ServerConfigSchema.shape.pbdbOceanCodes.safeParse(
    normalizeEnv({ ocean: process.env[ENV_MAP.pbdbOceanCodes] }).ocean,
  );
  return parsed.success && parsed.data;
}
