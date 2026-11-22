#!/usr/bin/env node
/**
 * ClimeqAI & VALENQ Engine Official Model Context Protocol (MCP) Server (v1.2.0)
 *
 * Zero-dependency Node.js (>= 18) stdio MCP server compatible with Claude Desktop,
 * Cursor, Windsurf, VS Code GitHub Copilot, and custom MCP clients.
 *
 * Environment Variables:
 *   CLIMEQ_API_KEY       - Required for /api/v1/integrations/* M2M endpoints (format: sust_<48_hex>)
 *   CLIMEQ_BASE_URL      - Optional API base URL (default: https://app.climeqai.com)
 *   CLIMEQ_DATA_VERSION  - Optional default catalog selector (default: ^2026.1)
 *   CLIMEQ_TIMEOUT_MS    - Optional HTTP request timeout in milliseconds (default: 30000)
 */

const SERVER_NAME = "climeqai-mcp-server";
const SERVER_VERSION = "1.2.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];

function getConfig() {
  const rawBase = (process.env.CLIMEQ_BASE_URL || "https://app.climeqai.com").trim().replace(/\/+$/, "");
  const apiKey = (process.env.CLIMEQ_API_KEY || "").trim();
  const defaultDataVersion = (process.env.CLIMEQ_DATA_VERSION || "^2026.1").trim();
  const timeoutMs = Math.max(1000, Number.parseInt(process.env.CLIMEQ_TIMEOUT_MS || "30000", 10) || 30000);
  return { baseUrl: rawBase, apiKey, defaultDataVersion, timeoutMs };
}

async function callClimeqApi({ method, path, query, body, requiresAuth = true }) {
  const { baseUrl, apiKey, timeoutMs } = getConfig();

  if (requiresAuth && !apiKey) {
    return {
      ok: false,
      status: 401,
      payload: {
        success: false,
        errorCode: "missing_api_key_env",
        message:
          "CLIMEQ_API_KEY environment variable is not set. Generate an M2M API key (sust_<48_hex>) in ClimeqAI Security -> API Keys and configure CLIMEQ_API_KEY in your MCP client.",
      },
    };
  }

  const url = new URL(`${baseUrl}${path}`);
  if (query && typeof query === "object") {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const headers = {
    Accept: "application/json",
    "User-Agent": `${SERVER_NAME}/${SERVER_VERSION}`,
  };
  if (requiresAuth && apiKey) {
    headers["X-Api-Key"] = apiKey;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });

    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { rawBody: text };
    }

    const logicalFailure = parsed && typeof parsed === "object" && parsed.success === false;
    return {
      ok: response.ok && !logicalFailure,
      status: response.status,
      payload: parsed,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      payload: {
        success: false,
        errorCode: "network_or_timeout_error",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const CALC_OR_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

export const TOOLS = [
  {
    name: "climeq_search_factors",
    description:
      "Search ClimeqAI governed global emission factor datasets and organization-owned private factors with optional filters for region, year, category, source, unitType, and dataVersion.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keywords (e.g., 'structural steel', 'natural gas')." },
        category: { type: "string", description: "Optional category filter." },
        region: { type: "string", description: "ISO country or region code (e.g., 'TR', 'DE', 'EU', 'US')." },
        year: { type: "integer", description: "Reference validity year (e.g., 2025)." },
        source: { type: "string", description: "Dataset source filter (e.g., 'DEFRA', 'EPA', 'EXIOBASE')." },
        unitType: { type: "string", description: "Unit family (e.g., 'Weight', 'Energy', 'Money', 'Distance')." },
        dataVersion: { type: "string", description: "Catalog release selector (e.g., '^2026.1', '2026.1')." },
        page: { type: "integer", minimum: 1, maximum: 5, default: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 20, default: 10 },
      },
    },
    handler: (args) =>
      callClimeqApi({
        method: "GET",
        path: "/api/v1/integrations/data/search",
        query: { ...args, dataVersion: args.dataVersion || getConfig().defaultDataVersion },
      }),
  },
  {
    name: "climeq_list_unit_types",
    description:
      "List all physical unit families (Energy, Weight, Volume, Distance, WeightOverDistance, PassengerOverDistance, Area, Number, Time) and supported ISO 4217 currencies accepted by ClimeqAI.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: { type: "object", properties: {} },
    handler: () => callClimeqApi({ method: "GET", path: "/api/v1/integrations/data/unit-types" }),
  },
  {
    name: "climeq_list_regions",
    description:
      "Discover canonical ISO-3166 country codes, continental/sub-national zones, and hierarchical geographic fallback chains.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Optional code or country name filter (e.g., 'TR', 'Germany')." },
      },
    },
    handler: (args) => callClimeqApi({ method: "GET", path: "/api/v1/integrations/data/regions", query: args }),
  },
  {
    name: "climeq_list_data_versions",
    description:
      "List ClimeqAI emission factor catalog releases, release statistics, datasets, and markdown changelogs.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: { type: "object", properties: {} },
    handler: () => callClimeqApi({ method: "GET", path: "/api/v1/integrations/data/versions" }),
  },
  {
    name: "climeq_list_private_factors",
    description: "List supplier-specific EPD or primary emission factors owned by the authenticated organization.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "integer", minimum: 1, default: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    },
    handler: (args) => callClimeqApi({ method: "GET", path: "/api/v1/integrations/private-factors", query: args }),
  },
  {
    name: "climeq_create_private_factor",
    description:
      "Create a tenant-isolated private emission factor (e.g., verified supplier EPD) usable immediately in calculations and VALENQ Engine (`accessType: 'private'`).",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["name", "activityId", "unit", "co2eTotal"],
      properties: {
        name: { type: "string" },
        activityId: { type: "string" },
        category: { type: "string" },
        region: { type: "string" },
        year: { type: "integer" },
        unit: { type: "string" },
        co2eTotal: { type: "number", exclusiveMinimum: 0 },
        source: { type: "string" },
        sourceLink: { type: "string" },
        sourceLcaActivity: { type: "string" },
        uncertainty: { type: "number" },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/private-factors", body: args }),
  },
  {
    name: "climeq_valenq_suggest",
    description:
      "VALENQ Engine Mapping Agent v1 (`suggest`): Rank candidate emission factors for unstructured invoice, ERP, or BOM descriptions without calculating emissions. Supports source/excludeSource, accessType ('public'|'private'|'all'), regionFallback, effort ('low'|'fast'|'high'|'thorough'), explainResults, PACT DQI, and structured notices[].",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", description: "Raw invoice, purchase order, or material line description." },
        unit: { type: "string", description: "Optional physical unit or ISO currency (e.g., 'kg', 'kWh', 'EUR')." },
        unitType: { type: "string", description: "Optional unit family ('Weight', 'Energy', 'Money', etc.)." },
        region: { type: "string", description: "Target ISO country/region code (e.g., 'TR', 'DE')." },
        regionFallback: { type: "boolean", description: "Set false to forbid geographic fallback (default: true)." },
        year: { type: "integer" },
        source: { type: "string", description: "Include only this source (mutually exclusive with excludeSource)." },
        excludeSource: {
          type: "array",
          items: { type: "string" },
          description: "Sources to exclude (mutually exclusive with source).",
        },
        accessType: { type: "string", enum: ["public", "private", "all"], default: "all" },
        requiredCategory: { type: "string" },
        sourceLcaActivity: { type: "string" },
        scope: { type: "integer", enum: [1, 2, 3] },
        effort: { type: "string", enum: ["fast", "low", "thorough", "high"], default: "high" },
        explainResults: { type: "boolean", default: true },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 5 },
        dataVersion: { type: "string" },
      },
    },
    handler: (args) =>
      callClimeqApi({
        method: "POST",
        path: "/api/v1/integrations/mapping-agent/suggest",
        body: { ...args, dataVersion: args.dataVersion || getConfig().defaultDataVersion },
      }),
  },
  {
    name: "climeq_valenq_estimate",
    description:
      "VALENQ Engine Mapping Agent v1 (`estimate`): Autonomously map unstructured text to the best emission factor and calculate CO2e emissions, applying currency-aligned compound CPI deflation (`applyInflationAdjustment`) for monetary inputs and returning PACT DQI, uncertaintyRangeKg, top1Explanation, and notices[].",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["text", "amount", "unit"],
      properties: {
        text: { type: "string", description: "Raw ERP, invoice, or BOM line item description." },
        amount: { type: "number", exclusiveMinimum: 0 },
        unit: { type: "string", description: "Physical unit ('kg', 't', 'kWh', 'L') or currency ('EUR', 'USD', 'TRY')." },
        region: { type: "string" },
        regionFallback: { type: "boolean", default: true },
        year: { type: "integer" },
        applyInflationAdjustment: {
          type: "integer",
          description: "Spend year (e.g., 2026) for compound CPI inflation adjustment on monetary inputs.",
        },
        source: { type: "string" },
        excludeSource: { type: "array", items: { type: "string" } },
        accessType: { type: "string", enum: ["public", "private", "all"], default: "all" },
        effort: { type: "string", enum: ["fast", "low", "thorough", "high"], default: "high" },
        explainResults: { type: "boolean", default: true },
        persist: { type: "boolean", default: false },
        externalReferenceId: { type: "string" },
        dataVersion: { type: "string" },
      },
    },
    handler: (args) =>
      callClimeqApi({
        method: "POST",
        path: "/api/v1/integrations/mapping-agent/estimate",
        body: { ...args, dataVersion: args.dataVersion || getConfig().defaultDataVersion },
      }),
  },
  {
    name: "climeq_valenq_estimate_batch",
    description:
      "VALENQ Engine Batch Mapping & Estimation: Autonomously map and calculate GHG emissions for up to 100 unstructured ERP/BOM line items in a single request.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["items"],
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: {
            type: "object",
            required: ["text", "amount", "unit"],
            properties: {
              lineId: { type: "string" },
              text: { type: "string" },
              amount: { type: "number", exclusiveMinimum: 0 },
              unit: { type: "string" },
              region: { type: "string" },
              year: { type: "integer" },
              category: { type: "string" },
            },
          },
        },
        dataVersion: { type: "string" },
        includeOpenLcaPackage: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({
        method: "POST",
        path: "/api/v1/integrations/mapping-agent/estimate/batch",
        body: { ...args, dataVersion: args.dataVersion || getConfig().defaultDataVersion },
      }),
  },
  {
    name: "climeq_estimate_by_classification",
    description:
      "Calculate physical or spend-based GHG emissions from standard industry/customs taxonomy codes (UNSPSC, NAICS, ISIC, NACE, MCC, HS_CODE).",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["classificationType", "classificationCode", "amount", "unitOrCurrency"],
      properties: {
        classificationType: { type: "string", enum: ["UNSPSC", "NAICS", "ISIC", "NACE", "MCC", "HS_CODE"] },
        classificationCode: { type: "string" },
        amount: { type: "number", exclusiveMinimum: 0 },
        unitOrCurrency: { type: "string" },
        regionCode: { type: "string" },
        year: { type: "integer" },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/classifications/estimate", body: args }),
  },
  {
    name: "climeq_calculate_emission",
    description:
      "Core ClimeqAI GHG calculation engine supporting deterministic emissionFactorId/activityCode, strict regionFallback/yearFallback, custom tenant rules, optional ledger persistence (`persist`), and SHA-256 `anchorToBlockchain`.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["amount", "unit"],
      properties: {
        emissionFactorId: { type: "string" },
        activityCode: { type: "string" },
        description: { type: "string" },
        scope: { type: "integer", enum: [1, 2, 3], default: 3 },
        amount: { type: "number", exclusiveMinimum: 0 },
        unit: { type: "string" },
        region: { type: "string" },
        regionFallback: { type: "boolean", default: true },
        year: { type: "integer" },
        yearFallback: { type: "boolean", default: true },
        dataVersion: { type: "string" },
        calculationMethod: { type: "string", enum: ["ar6", "ar5", "ar4"], default: "ar6" },
        persist: { type: "boolean", default: false },
        anchorToBlockchain: { type: "boolean", default: false },
        externalReferenceId: { type: "string" },
      },
    },
    handler: (args) =>
      callClimeqApi({
        method: "POST",
        path: "/api/v1/integrations/emissions/calculate",
        body: { ...args, dataVersion: args.dataVersion || getConfig().defaultDataVersion },
      }),
  },
  {
    name: "climeq_calculate_electricity",
    description:
      "Calculate GHG Protocol Scope 2 dual reporting (Location-Based + AIB Residual Mix Market-Based with GO/IREC/YEK-G/PPA certificates) and Scope 3 Category 3 FERA (WTT + T&D losses).",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["amount", "countryOrGridZone"],
      properties: {
        amount: { type: "number", exclusiveMinimum: 0 },
        unit: { type: "string", default: "kWh" },
        countryOrGridZone: { type: "string", description: "Country or sub-grid code (e.g., 'TR', 'DE', 'FR')." },
        year: { type: "integer" },
        contractType: {
          type: "string",
          enum: ["GO", "IREC", "YEK-G", "PPA_GREEN", "SELF_SOLAR", "GRID_RESIDUAL"],
        },
        greenElectricityKwh: { type: "number" },
        certificateId: { type: "string" },
        includeWttAndTd: { type: "boolean", default: true },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/energy/electricity", body: args }),
  },
  {
    name: "climeq_calculate_fuel",
    description:
      "Calculate Scope 1 direct combustion (TTW), biofuel blends (B5-B100, E5-E100, HVO100, SAF), hydrogen conversions, out-of-scope biogenic CO2, and Scope 3.3 upstream WTT.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["fuelType", "amount"],
      properties: {
        fuelType: { type: "string", description: "e.g., 'diesel', 'diesel_b7', 'hvo100', 'natural_gas', 'saf', 'hydrogen'." },
        amount: { type: "number", exclusiveMinimum: 0 },
        unit: { type: "string", default: "L" },
        region: { type: "string" },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/energy/fuel", body: args }),
  },
  {
    name: "climeq_calculate_heat_steam",
    description:
      "Calculate Scope 2 purchased district heating, steam, hot water, or cooling emissions plus distribution thermal losses and Scope 3.3 FERA.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["amount"],
      properties: {
        energyType: {
          type: "string",
          enum: ["district_heating", "steam", "hot_water", "chilled_water", "cooling"],
          default: "district_heating",
        },
        amount: { type: "number", exclusiveMinimum: 0 },
        unit: { type: "string", default: "MWh" },
        region: { type: "string", default: "Global" },
        thermalLossPercent: { type: "number", minimum: 0, maximum: 50 },
        includeWttAndThermalLosses: { type: "boolean", default: true },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/energy/heat", body: args }),
  },
  {
    name: "climeq_calculate_intermodal_freight",
    description:
      "Calculate ISO 14083 / GLEC v3.2 multimodal freight emissions across Road, Sea, Air, and Rail legs, transshipment hubs, and refrigerated cargo.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        originCountry: { type: "string" },
        originCity: { type: "string" },
        destinationCountry: { type: "string" },
        destinationCity: { type: "string" },
        transportMode: { type: "string", enum: ["Auto", "Road", "Sea", "Air", "Rail"], default: "Auto" },
        cargoWeightTons: { type: "number" },
        isRefrigerated: { type: "boolean", default: false },
        supplyChainStage: { type: "string", enum: ["Upstream", "Downstream"], default: "Upstream" },
        legs: { type: "array", items: { type: "object" } },
        hubs: { type: "array", items: { type: "object" } },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/freight/intermodal", body: args }),
  },
  {
    name: "climeq_calculate_procurement_spend",
    description:
      "Calculate Scope 3 Category 1 spend-based emissions using EXIOBASE Basic Price margin stripping and IMF WEO CPI inflation adjustment.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["amount", "currency", "category"],
      properties: {
        amount: { type: "number", exclusiveMinimum: 0 },
        currency: { type: "string", description: "ISO 4217 currency code (e.g., 'EUR', 'USD', 'TRY')." },
        category: { type: "string", description: "Spend category or description (e.g., 'IT_SERVICES', 'STEEL')." },
        spendYear: { type: "integer" },
        countryCode: { type: "string" },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/procurement/spend", body: args }),
  },
  {
    name: "climeq_calculate_air_travel",
    description:
      "Calculate Scope 3.6 business flight emissions from IATA airport codes with cabin class multipliers and separate ISO 14083 Radiative Forcing disclosure.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["origin", "destination"],
      properties: {
        origin: { type: "string", description: "Origin IATA airport code (e.g., 'IST', 'LHR')." },
        destination: { type: "string", description: "Destination IATA airport code (e.g., 'FRA', 'JFK')." },
        passengers: { type: "integer", minimum: 1, default: 1 },
        cabinClass: { type: "string", enum: ["economy", "premium_economy", "business", "first"], default: "economy" },
        roundTrip: { type: "boolean", default: true },
        includeRadiativeForcing: { type: "boolean", default: false },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/travel/air", body: args }),
  },
  {
    name: "climeq_calculate_commuting",
    description:
      "Calculate Scope 3 Category 7 annual employee commuting and teleworking (work-from-home) electricity emissions.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["employeesCount", "oneWayCommuteDistanceKm"],
      properties: {
        employeesCount: { type: "integer", minimum: 1 },
        workingDaysPerYear: { type: "integer", default: 220 },
        oneWayCommuteDistanceKm: { type: "number", minimum: 0 },
        travelMode: {
          type: "string",
          enum: ["car", "rail", "metro", "bus", "motorcycle", "bicycle", "walking"],
          default: "car",
        },
        fuelOrPowertrain: {
          type: "string",
          enum: ["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric", "average"],
          default: "average",
        },
        remoteWorkingDaysPerYear: { type: "integer", default: 0 },
        remoteWorkDailyElectricityKwh: { type: "number", default: 0 },
        countryCode: { type: "string", default: "TR" },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) =>
      callClimeqApi({ method: "POST", path: "/api/v1/integrations/travel/commuting", body: args }),
  },
  {
    name: "climeq_calculate_pcf",
    description:
      "Calculate ISO 14067 / WBCSD PACT Product Carbon Footprint (Cradle-to-Gate or Cradle-to-Grave) from a Bill of Materials (BOM), scrap rates, recycled content, and manufacturing energy.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["productName", "components"],
      properties: {
        productName: { type: "string" },
        boundaryType: { type: "string", enum: ["CradleToGate", "CradleToGrave"], default: "CradleToGate" },
        referenceFlowAmount: { type: "number", default: 1.0 },
        referenceFlowUnit: { type: "string", default: "unit" },
        primaryRegionOfUse: { type: "string" },
        components: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["materialName", "weightKg"],
            properties: {
              materialName: { type: "string" },
              weightKg: { type: "number", exclusiveMinimum: 0 },
              region: { type: "string" },
              recycledContentPercent: { type: "number", default: 0 },
              scrapRatePercent: { type: "number", default: 0 },
            },
          },
        },
        manufacturing: {
          type: "object",
          properties: {
            electricityKwh: { type: "number" },
            gridZone: { type: "string" },
            fuelKg: { type: "number" },
          },
        },
        persistProductImpact: { type: "boolean", default: false },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/pcf/estimate", body: args }),
  },
  {
    name: "climeq_screen_pcf_ai",
    description:
      "AI BOM-less Product Carbon Footprint screening: Estimate product mass composition and Cradle-to-Gate CO2e when no Bill of Materials is available.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["productName"],
      properties: {
        productName: { type: "string" },
        productCategory: { type: "string" },
        hsOrUnspscCode: { type: "string" },
        totalWeightKg: { type: "number" },
        manufacturingRegion: { type: "string" },
        destinationRegion: { type: "string" },
        transportMode: { type: "string", enum: ["Road", "Sea", "Air", "Rail"] },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/pcf/screen", body: args }),
  },
  {
    name: "climeq_estimate_cbam_liability",
    description:
      "Calculate EU CBAM (Regulation 2023/956) embedded direct/indirect/precursor emissions by CN code, 2026-2034 free allocation phase-out deduction, and net payable CBAM certificate cost in EUR.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["cnCode", "originCountry"],
      properties: {
        cnCode: { type: "string", description: "EU Combined Nomenclature code (e.g., '7208' steel, '7601' aluminum, '2523' cement)." },
        productDescription: { type: "string" },
        netMassTons: { type: "number", exclusiveMinimum: 0, default: 1.0 },
        originCountry: { type: "string", description: "ISO country of origin (e.g., 'TR', 'IN', 'CN')." },
        directEmissionsTco2ePerTon: { type: "number" },
        electricityConsumptionMwhPerTon: { type: "number" },
        precursorEmissionsTco2e: { type: "number", default: 0 },
        carbonPricePaidInOriginEurPerTon: { type: "number", default: 0 },
        euEtsCarbonPriceEurPerTon: { type: "number", default: 75.0 },
        reportingYear: { type: "integer", default: 2026 },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/cbam/estimate", body: args }),
  },
  {
    name: "climeq_calculate_cloud_carbon",
    description:
      "Calculate AWS, Azure, or GCP cloud workload operational (PUE-adjusted) and Scope 3 hardware embodied carbon emissions.",
    annotations: CALC_OR_WRITE_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["provider", "region"],
      properties: {
        provider: { type: "string", enum: ["aws", "azure", "gcp"] },
        region: { type: "string", description: "Cloud region (e.g., 'eu-central-1', 'westeurope', 'europe-west1')." },
        vcpuHours: { type: "number", default: 0 },
        memoryGbHours: { type: "number", default: 0 },
        storageGbHours: { type: "number", default: 0 },
        storageType: { type: "string", enum: ["ssd", "hdd"], default: "ssd" },
        networkEgressGb: { type: "number", default: 0 },
        includeEmbodiedEmissions: { type: "boolean", default: true },
        persist: { type: "boolean", default: false },
      },
    },
    handler: (args) => callClimeqApi({ method: "POST", path: "/api/v1/integrations/cloud/calculate", body: args }),
  },
  {
    name: "climeq_verify_dpp",
    description:
      "Publicly resolve an EU ESPR Digital Product Passport via GS1 Digital Link (`gtin` + `serial`) or passport `uid` without requiring an API key.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        gtin: { type: "string", description: "GS1 GTIN-14 / EAN code (use together with `serial`)." },
        serial: { type: "string", description: "Item serial number (use together with `gtin`)." },
        uid: { type: "string", description: "Direct Digital Product Passport UID if resolving by UID." },
      },
    },
    handler: (args) => {
      if (args.gtin && args.serial) {
        return callClimeqApi({
          method: "GET",
          path: `/api/public/dpp/01/${encodeURIComponent(args.gtin)}/21/${encodeURIComponent(args.serial)}`,
          requiresAuth: false,
        });
      }
      if (args.uid) {
        return callClimeqApi({
          method: "GET",
          path: `/api/public/dpp/resolve/${encodeURIComponent(args.uid)}`,
          requiresAuth: false,
        });
      }
      return Promise.resolve({
        ok: false,
        status: 400,
        payload: {
          success: false,
          errorCode: "invalid_input",
          message: "Provide either (`gtin` and `serial`) or `uid`.",
        },
      });
    },
  },
];

const RESOURCES = [
  {
    uri: "climeq://docs/api-overview",
    name: "ClimeqAI & VALENQ Engine M2M API Architecture Overview",
    mimeType: "text/markdown",
    content: [
      "# ClimeqAI M2M API & VALENQ Engine Overview",
      "- **Authentication**: `X-Api-Key: sust_<48_hex>` header (organization-scoped, SHA-256 hashed).",
      "- **Rate Limit**: 60 requests/minute per API key (`Retry-After: 60` on HTTP `429`).",
      "- **Data Versioning**: Pass `dataVersion: '^2026.1'` (dynamic patch) or `'2026.1'` (pinned audit freeze).",
      "- **VALENQ Engine (`mapping-agent/*`)**: Supports `source`/`excludeSource`, `accessType` (`public`|`private`|`all`), `regionFallback`, `applyInflationAdjustment` (compound CPI deflator), `explainResults`/`top1Explanation`, PACT v2.2 `dqi`, and `notices[]`.",
      "- **OpenAPI 3.1 Spec**: `https://app.climeqai.com/assets/api/openapi.json`",
      "- **Official GitHub**: `https://github.com/climeqai`",
    ].join("\n"),
  },
  {
    uri: "climeq://docs/scopes-and-error-codes",
    name: "ClimeqAI API Key Scopes & Deterministic Error Codes",
    mimeType: "text/markdown",
    content: [
      "# API Scopes",
      "- `factors:search`: Search catalog, unit-types, regions, versions, and VALENQ Engine `suggest`.",
      "- `emissions:calculate`: Stateless calculations across core, VALENQ Engine, energy, freight, travel, spend, PCF, CBAM, and cloud.",
      "- `emissions:write`: Persist records (`persist: true`), async queue (`async: true`), and IoT `/telemetry/push`.",
      "- `emissions:read`: Read persisted emission records and audit trails.",
      "- `private-factors:read` / `write` / `delete`: Manage tenant-private EPD emission factors.",
      "",
      "# Deterministic Error Codes (`errorCode`)",
      "- `invalid_input` (400), `batch_limit_exceeded` (400), `missing_api_scope` (403), `license_restricted` (403), `no_emission_factors_found` (404), `rate_limit_exceeded` (429), `quota_exceeded` (429).",
    ].join("\n"),
  },
];

const PROMPTS = [
  {
    name: "audit-erp-spend-batch",
    description: "Map and calculate Scope 3 emissions for a batch of unstructured ERP purchase order lines using VALENQ Engine.",
    arguments: [
      { name: "invoiceLines", description: "Raw ERP or invoice lines (text, amount, unit/currency, region).", required: true },
      { name: "spendYear", description: "Invoice spend year for CPI deflation (e.g., 2026).", required: false },
    ],
  },
  {
    name: "cbam-import-liability-check",
    description: "Estimate EU CBAM (Regulation 2023/956) embedded emissions and EUR certificate cost for imported goods.",
    arguments: [
      { name: "cnCode", description: "EU CN tariff code (e.g., 7208, 7601, 2523).", required: true },
      { name: "originCountry", description: "ISO country of origin (e.g., TR, IN, CN).", required: true },
      { name: "netMassTons", description: "Imported net mass in metric tons.", required: true },
    ],
  },
];

export async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return {
      jsonrpc: "2.0",
      id: msg?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request." },
    };
  }

  // Notifications have no `id` and must not produce a response
  if (msg.id === undefined) {
    return null;
  }

  const { id, method, params = {} } = msg;

  try {
    switch (method) {
      case "initialize": {
        const clientVersion = params?.protocolVersion;
        const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(clientVersion)
          ? clientVersion
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiated,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: {
              name: SERVER_NAME,
              version: SERVER_VERSION,
            },
            instructions:
              "ClimeqAI & VALENQ Engine Carbon Intelligence MCP Server. Use `climeq_valenq_*` for unstructured ERP/BOM mapping, `climeq_calculate_*` for GHG Protocol Scope 1/2/3 & ISO 14067/14083 calculations, `climeq_estimate_cbam_liability` for EU CBAM Regulation 2023/956, and `climeq_verify_dpp` for GS1 Digital Product Passports.",
          },
        };
      }

      case "ping":
        return { jsonrpc: "2.0", id, result: {} };

      case "tools/list":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({
              name,
              description,
              inputSchema,
              annotations,
            })),
          },
        };

      case "tools/call": {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        const tool = TOOLS.find((t) => t.name === toolName);
        if (!tool) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown tool: ${toolName}` },
          };
        }

        const outcome = await tool.handler(toolArgs);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: !outcome.ok,
            content: [
              {
                type: "text",
                text: JSON.stringify(outcome.payload, null, 2),
              },
            ],
          },
        };
      }

      case "resources/list":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            resources: RESOURCES.map(({ uri, name, mimeType }) => ({ uri, name, mimeType })),
          },
        };

      case "resources/read": {
        const res = RESOURCES.find((r) => r.uri === params?.uri);
        if (!res) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown resource URI: ${params?.uri}` },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.content }],
          },
        };
      }

      case "prompts/list":
        return { jsonrpc: "2.0", id, result: { prompts: PROMPTS } };

      case "prompts/get": {
        const prompt = PROMPTS.find((p) => p.name === params?.name);
        if (!prompt) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown prompt: ${params?.name}` },
          };
        }
        const args = params?.arguments || {};
        const promptText =
          prompt.name === "cbam-import-liability-check"
            ? `Estimate the EU CBAM Regulation 2023/956 embedded emissions and net EUR certificate cost using \`climeq_estimate_cbam_liability\` for CN code ${args.cnCode || "<cnCode>"}, origin ${args.originCountry || "<originCountry>"}, and net mass ${args.netMassTons || 1} tons, then explain the free allocation phase-out impact.`
            : `Process the following ERP lines using \`climeq_valenq_estimate\` or \`climeq_valenq_estimate_batch\` (spend year: ${args.spendYear || 2026}), flag any items with \`qualityLabel: "review"\` or \`notices[]\`, and summarize total tCO2e:\n\n${args.invoiceLines || ""}`;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            description: prompt.description,
            messages: [{ role: "user", content: { type: "text", text: promptText } }],
          },
        };
      }

      default:
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : "Internal MCP server error",
      },
    };
  }
}

export function startStdioServer() {
  let buffer = Buffer.alloc(0);

  function sendResponse(obj, useContentLength) {
    if (!obj) return;
    const json = JSON.stringify(obj);
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, "utf8");
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }

  async function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading CR/LF whitespace between messages
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
        start++;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
      }
      if (buffer.length === 0) break;

      const headAscii = buffer.subarray(0, Math.min(buffer.length, 32)).toString("ascii");
      if (/^Content-Length:/i.test(headAscii)) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;
        const headerText = buffer.subarray(0, headerEnd).toString("ascii");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLen = Number.parseInt(match[1], 10);
        const totalLen = headerEnd + 4 + contentLen;
        if (buffer.length < totalLen) break;
        const bodyStr = buffer.subarray(headerEnd + 4, totalLen).toString("utf8");
        buffer = buffer.subarray(totalLen);
        try {
          const parsed = JSON.parse(bodyStr);
          const reply = await handleJsonRpcMessage(parsed);
          sendResponse(reply, true);
        } catch {
          sendResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, true);
        }
      } else {
        const nlIndex = buffer.indexOf(0x0a);
        if (nlIndex === -1) break;
        const lineStr = buffer.subarray(0, nlIndex).toString("utf8").trim();
        buffer = buffer.subarray(nlIndex + 1);
        if (!lineStr) continue;
        try {
          const parsed = JSON.parse(lineStr);
          const reply = await handleJsonRpcMessage(parsed);
          sendResponse(reply, false);
        } catch {
          sendResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, false);
        }
      }
    }
  }

  let processing = Promise.resolve();
  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    processing = processing.then(drainBuffer).catch(() => {});
  });
}

// Auto-start when invoked directly via CLI (`node climeqai-mcp.mjs` or `npx @climeqai/mcp-server`)
const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("climeqai-mcp.mjs") ||
    process.argv[1].endsWith("climeqai-mcp-server.mjs") ||
    process.argv[1].endsWith("climeqai-mcp"));
if (isMain) {
  startStdioServer();
}
