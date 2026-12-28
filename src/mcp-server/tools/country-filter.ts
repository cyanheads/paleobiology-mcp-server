/** @fileoverview PBDB country/continent list grammar shared by spatial filters. */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { createCounter } from '@cyanheads/mcp-ts-core/utils';
import { arePbdbOceanCodesEnabled } from '@/config/server-config.js';
import { blankAsUnset } from '@/mcp-server/tools/blank-as-unset.js';

const oceans = arePbdbOceanCodesEnabled();
const code = `(?:[A-Z]{2}|NOA|SOA|EUR|ASI|AFR|AUS|ATA|OCE|IOC${oceans ? '|O[1-7]' : ''})`;
const oceanCalls = createCounter(
  'paleobiology.search.ocean_code',
  'PBDB selections using ocean codes in the country filter',
  '{call}',
);

/** Normalize PBDB codes while preserving per-token exclusion/subtraction operators. */
export const CountryFilterSchema = z
  .string()
  .overwrite((value) =>
    value
      .split(',')
      .map((raw) => {
        const token = raw.trim().toUpperCase();
        return token.startsWith('!') || token.startsWith('^')
          ? token[0] + token.slice(1).trim()
          : token;
      })
      .join(','),
  )
  .regex(
    new RegExp(`^[!^]?${code}(?:,\\^?${code})*$`),
    `Use comma-separated two-letter country codes${oceans ? ', ocean codes O1–O7' : ''} or PBDB continent codes (NOA, SOA, EUR, ASI, AFR, AUS, ATA, OCE, IOC), with ! only before the first code and ^ before subtracted codes.`,
  );

/** Show only the codes the operator permits. */
export const CountryInputSchema = blankAsUnset(CountryFilterSchema.optional()).describe(
  `Comma-separated PBDB country (GB maps to UK)${oceans ? ', ocean (O1–O7)' : ''} or continent codes. Leading ! excludes a list and ^ subtracts one code, e.g. NOA,^US.`,
);

/** Count each validated selection once, even if staging requires another request. */
export function resolveCountry(country: string, ctx: Context): string {
  if (/O[1-7]/.test(country)) {
    ctx.log.info('PBDB country filter includes ocean codes');
    oceanCalls.add(1);
  }
  // No valid three-letter continent code contains GB.
  return country.replaceAll('GB', 'UK');
}
