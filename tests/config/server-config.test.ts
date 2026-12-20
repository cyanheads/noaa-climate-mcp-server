/**
 * @fileoverview Server pagination configuration and its process-wide schema policy.
 * @module tests/config/server-config.test
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Load definitions after the process configuration has been selected. */
async function paginatedDefinitions() {
  return Promise.all([
    import('@/mcp-server/tools/definitions/noaa-climate-get-daily-summaries.tool.js').then(
      (m) => m.noaaClimateGetDailySummaries,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-get-normals.tool.js').then(
      (m) => m.noaaClimateGetNormals,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-fetch-data.tool.js').then(
      (m) => m.noaaClimateFetchData,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-find-locations.tool.js').then(
      (m) => m.noaaClimateFindLocations,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-find-stations.tool.js').then(
      (m) => m.noaaClimateFindStations,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-list-data-categories.tool.js').then(
      (m) => m.noaaClimateListDataCategories,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-list-data-types.tool.js').then(
      (m) => m.noaaClimateListDataTypes,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-list-datasets.tool.js').then(
      (m) => m.noaaClimateListDatasets,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-list-location-categories.tool.js').then(
      (m) => m.noaaClimateListLocationCategories,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-search-storm-events.tool.js').then(
      (m) => m.noaaClimateSearchStormEvents,
    ),
    import('@/mcp-server/tools/definitions/noaa-climate-get-billion-dollar-disasters.tool.js').then(
      (m) => m.noaaClimateGetBillionDollarDisasters,
    ),
  ]);
}

function oversizedPage(name: string) {
  const dates = { startDate: '2024-01-01', endDate: '2024-01-02' };
  const stationId = 'USW00014732';
  switch (name) {
    case 'noaa_climate_fetch_data':
      return { datasetId: 'GHCND', ...dates, limit: 1001 };
    case 'noaa_climate_get_daily_summaries':
      return { stationId, ...dates, datatypeId: ['TMAX'], limit: 1001 } as const;
    case 'noaa_climate_get_normals':
      return { stationId, granularity: 'monthly', limit: 1001 } as const;
    case 'noaa_climate_search_storm_events':
      return { year: 2024, limit: 101 };
    case 'noaa_climate_get_billion_dollar_disasters':
      return { limit: 101 };
    default:
      return { limit: 1001 };
  }
}

describe('NOAA_CLAMP_LIMITS', () => {
  it('restores schema rejection on both contract surfaces for all paginated tools', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_CLAMP_LIMITS', 'false');
    const definitions = await paginatedDefinitions();
    for (const definition of definitions) {
      const maximum = [
        'noaa_climate_search_storm_events',
        'noaa_climate_get_billion_dollar_disasters',
      ].includes(definition.name)
        ? 100
        : 1000;
      expect(z.toJSONSchema(definition.input).properties?.limit).toMatchObject({ maximum });
      const args = oversizedPage(definition.name);
      const result = await runToolContract(definition, args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
      const text = result.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('\n');
      expect(text).toContain('limit');
      expect(text).toContain(String(maximum));
    }
  });

  it('advertises and accepts oversized limits by default for all paginated tools', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_CLAMP_LIMITS', undefined);
    const definitions = await paginatedDefinitions();
    for (const definition of definitions) {
      expect(z.toJSONSchema(definition.input).properties?.limit).toMatchObject({
        maximum: Number.MAX_SAFE_INTEGER,
      });
      const args = oversizedPage(definition.name);
      expect(definition.input.safeParse(args).success).toBe(true);
    }
  });

  it.each([undefined, '', '\u0024{user_config.noaa_clamp_limits}', 'true', 'false'])(
    'sets the advertised and validated page policy for %j',
    async (value) => {
      vi.resetModules();
      vi.stubEnv('NOAA_CLAMP_LIMITS', value);
      const { getPaginationConfig } = await import('@/config/server-config.js');
      const { pageLimitSchema } = await import(
        '@/mcp-server/tools/definitions/shared/validation.js'
      );
      const enabled = value !== 'false';
      expect(getPaginationConfig().clampLimits).toBe(enabled);
      for (const maximum of [100, 1000]) {
        const schema = pageLimitSchema(maximum);
        expect(schema.safeParse(maximum).success).toBe(true);
        expect(schema.safeParse(maximum + 1).success).toBe(enabled);
        expect(z.toJSONSchema(schema).maximum).toBe(enabled ? Number.MAX_SAFE_INTEGER : maximum);
        for (const invalid of [0, -1, 1.5, 'many', Infinity, NaN]) {
          expect(schema.safeParse(invalid).success).toBe(false);
        }
      }
      vi.stubEnv('NOAA_CLAMP_LIMITS', enabled ? 'false' : 'true');
      expect(getPaginationConfig().clampLimits).toBe(enabled);
      expect(pageLimitSchema(1000).safeParse(1001).success).toBe(enabled);
    },
  );

  it.each(['typo', 'TRUE', 'FALSE', '1', '0', 'yes', 'no', ' true '])(
    'rejects non-boolean spelling %j without exposing credentials',
    async (value) => {
      vi.resetModules();
      vi.stubEnv('NOAA_CLAMP_LIMITS', value);
      vi.stubEnv('NOAA_CDO_TOKEN', 'config-test-secret-sentinel');
      const { getPaginationConfig } = await import('@/config/server-config.js');
      expect(getPaginationConfig).toThrow('NOAA_CLAMP_LIMITS');
      try {
        getPaginationConfig();
        throw new Error('Expected configuration rejection');
      } catch (error) {
        expect(String(error)).not.toContain('config-test-secret-sentinel');
        expect(error).toMatchObject({ code: JsonRpcErrorCode.ConfigurationError });
      }
    },
  );
});

describe('NOAA_CDO_TOKEN lazy config and optional install manifests (#74)', () => {
  it.each([
    undefined,
    '',
    '   ',
    '\u0024{user_config.noaa_cdo_token}',
    '\u0024{user_config.NOAA_CDO_TOKEN}',
  ])(
    'rejects missing or placeholder token %j with -32008 while keyless config reads succeed',
    async (value) => {
      vi.resetModules();
      vi.stubEnv('NOAA_CDO_TOKEN', value);
      const { dataframeDropEnabled, getPaginationConfig, getServerConfig } = await import(
        '@/config/server-config.js'
      );

      expect(getPaginationConfig()).toEqual({ clampLimits: true });
      expect(dataframeDropEnabled()).toBe(false);
      try {
        getServerConfig();
        throw new Error('Expected configuration rejection');
      } catch (error) {
        expect(error).toMatchObject({ code: JsonRpcErrorCode.ConfigurationError });
        expect(String(error)).toContain('NOAA_CDO_TOKEN');
      }
    },
  );

  it('loads NOAA_CDO_TOKEN when configured', async () => {
    vi.resetModules();
    vi.stubEnv('NOAA_CDO_TOKEN', 'test-cdo-token-value');
    const { getServerConfig } = await import('@/config/server-config.js');
    expect(getServerConfig()).toEqual({ token: 'test-cdo-token-value', clampLimits: true });
  });

  it('declares NOAA_CDO_TOKEN optional with CDO-only scope across manifest.json, plugin.json, and server.json', () => {
    const root = resolve(import.meta.dirname, '../..');
    const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8')) as {
      server: { mcp_config: { env: Record<string, string> } };
      user_config: Record<string, Record<string, unknown>>;
    };
    const claudePlugin = JSON.parse(
      readFileSync(resolve(root, '.claude-plugin/plugin.json'), 'utf8'),
    ) as {
      userConfig: Record<string, Record<string, unknown>>;
      mcpServers: Record<string, { env: Record<string, string> }>;
    };
    const serverJson = JSON.parse(readFileSync(resolve(root, 'server.json'), 'utf8')) as {
      packages: Array<{
        transport: { type: string };
        environmentVariables: Array<Record<string, unknown>>;
      }>;
    };

    const mcpbToken = manifest.user_config.noaa_cdo_token!;
    expect(mcpbToken.required).toBe(false);
    expect(mcpbToken.default).toBe('');
    expect(mcpbToken.sensitive).toBe(true);
    expect(manifest.server.mcp_config.env.NOAA_CDO_TOKEN).toBe(
      '\u0024{user_config.noaa_cdo_token}',
    );

    const pluginToken = claudePlugin.userConfig.NOAA_CDO_TOKEN!;
    expect(pluginToken.required).toBe(false);
    expect(pluginToken.default).toBe('');
    expect(pluginToken.sensitive).toBe(true);
    expect(claudePlugin.mcpServers['noaa-climate-mcp-server']?.env.NOAA_CDO_TOKEN).toBe(
      '\u0024{user_config.NOAA_CDO_TOKEN}',
    );

    const serverTokens = serverJson.packages.map((pkg) =>
      pkg.environmentVariables.find((entry) => entry.name === 'NOAA_CDO_TOKEN'),
    );
    expect(serverTokens).toHaveLength(2);
    for (const tokenEntry of serverTokens) {
      expect(tokenEntry?.isRequired).toBe(false);
    }

    const descriptions = [
      String(mcpbToken.description ?? ''),
      String(pluginToken.description ?? ''),
      ...serverTokens.map((entry) => String(entry?.description ?? '')),
    ];
    for (const description of descriptions) {
      expect(description).toContain('CDO');
      expect(description).toContain('daily summaries');
      expect(description).toContain('1991–2020');
      expect(description).toContain('Storm Events');
      expect(description).toContain('Billion-Dollar Disasters');
    }
  });
});
