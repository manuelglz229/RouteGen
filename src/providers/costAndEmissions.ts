import {
  CARGO_TYPE_META,
  type CargoSpec,
  type LegMode,
  type ShipmentLoadType,
} from '../types/logistics';

export interface ModeCostEmissionParams {
  co2GramsPerTonneKm: number;
  baseEurPerTonneKm: number;
  fixedHandlingEur: number;
  minChargeEur: number;
}

const MODE_PARAMS: Record<LegMode, ModeCostEmissionParams> = {
  road: {
    co2GramsPerTonneKm: 76, // Heavy Duty Truck (Euro VI articulated)
    baseEurPerTonneKm: 0.115,
    fixedHandlingEur: 95,
    minChargeEur: 180,
  },
  rail: {
    co2GramsPerTonneKm: 22,
    baseEurPerTonneKm: 0.048,
    fixedHandlingEur: 260,
    minChargeEur: 420,
  },
  sea: {
    co2GramsPerTonneKm: 14,
    baseEurPerTonneKm: 0.014,
    fixedHandlingEur: 540,
    minChargeEur: 680,
  },
  air: {
    co2GramsPerTonneKm: 540,
    baseEurPerTonneKm: 0.92,
    fixedHandlingEur: 320,
    minChargeEur: 580,
  },
};

export type EffectiveLoadType = Exclude<ShipmentLoadType, 'auto'>;

export function resolveEffectiveLoadType(
  cargo: CargoSpec,
  mode: LegMode
): EffectiveLoadType {
  const isFullUnitBySize = cargo.volumeM3 >= 18 || cargo.weightKg >= 12000;

  if (cargo.loadType === 'auto') {
    if (cargo.cargoType === 'liquid_bulk') return 'LIQUID_BULK';
    if (cargo.cargoType === 'oversized') return 'BREAKBULK';
    if (cargo.cargoType === 'automotive') return 'RORO';
    if (cargo.cargoType === 'heavy_bulk' && cargo.weightKg >= 20000) return 'DRY_BULK';

    if (mode === 'road') return isFullUnitBySize ? 'FTL' : 'LTL';
    if (mode === 'sea' || mode === 'rail') return isFullUnitBySize ? 'FCL' : 'LCL';
    return cargo.cargoType === 'high_value' || cargo.cargoType === 'pharma' || cargo.weightKg <= 1500
      ? 'AIR_EXPRESS'
      : 'LCL';
  }

  if (
    cargo.loadType === 'DRY_BULK' ||
    cargo.loadType === 'LIQUID_BULK' ||
    cargo.loadType === 'BREAKBULK' ||
    cargo.loadType === 'RORO'
  ) {
    if (mode === 'air') return 'LCL';
    return cargo.loadType;
  }

  if (mode === 'road') {
    if (cargo.loadType === 'FCL' || cargo.loadType === 'FTL') return 'FTL';
    if (cargo.loadType === 'LCL' || cargo.loadType === 'LTL') return 'LTL';
    return isFullUnitBySize ? 'FTL' : 'LTL';
  }

  if (mode === 'sea' || mode === 'rail') {
    if (cargo.loadType === 'FCL' || cargo.loadType === 'FTL') return 'FCL';
    if (cargo.loadType === 'LCL' || cargo.loadType === 'LTL') return 'LCL';
    return isFullUnitBySize ? 'FCL' : 'LCL';
  }

  if (cargo.loadType === 'AIR_EXPRESS') return 'AIR_EXPRESS';
  if (cargo.loadType === 'FCL' || cargo.loadType === 'FTL') return 'FCL';
  return 'LCL';
}

export interface LoadOperationalProfile {
  effectiveLoadType: EffectiveLoadType;
  dwellHours: number;
  extraTransfers: number;
  co2Factor: number;
  transitSpeedMultiplier: number;
  operationalSummary: string;
}

export function getLoadOperationalProfile(
  mode: LegMode,
  cargo: CargoSpec,
  distanceKm: number,
  options: { isDrayage?: boolean } = {}
): LoadOperationalProfile {
  const effectiveLoad = resolveEffectiveLoadType(cargo, mode);

  if (effectiveLoad === 'DRY_BULK') {
    if (mode === 'sea') {
      return {
        effectiveLoadType: 'DRY_BULK',
        dwellHours: 58,
        extraTransfers: 0,
        co2Factor: 0.92,
        transitSpeedMultiplier: 1.08,
        operationalSummary: 'Granelero Dry Bulk (bodega completa) · Carga/descarga en terminal granelera: 58 h',
      };
    }
    if (mode === 'rail') {
      return {
        effectiveLoadType: 'DRY_BULK',
        dwellHours: 14,
        extraTransfers: 0,
        co2Factor: 0.95,
        transitSpeedMultiplier: 1.03,
        operationalSummary: 'Vagón tolva granelero ferroviario · Carga por silo/pala: 14 h',
      };
    }
    if (mode === 'road') {
      return {
        effectiveLoadType: 'DRY_BULK',
        dwellHours: options.isDrayage ? 1.5 : 2.5,
        extraTransfers: 0,
        co2Factor: 1.04,
        transitSpeedMultiplier: 1.02,
        operationalSummary: options.isDrayage
          ? 'Acarreo en bañera/volquete hacia puerto o terminal granelera'
          : 'Bañera / volquete basculante granel sólido directo (2,5 h carga/descarga)',
      };
    }
  }

  if (effectiveLoad === 'LIQUID_BULK') {
    if (mode === 'sea') {
      return {
        effectiveLoadType: 'LIQUID_BULK',
        dwellHours: 42,
        extraTransfers: 0,
        co2Factor: 0.96,
        transitSpeedMultiplier: 1.04,
        operationalSummary: 'Buque tanque / ISO-Tank · Bombeo y limpieza en terminal líquida: 42 h',
      };
    }
    if (mode === 'rail') {
      return {
        effectiveLoadType: 'LIQUID_BULK',
        dwellHours: 14,
        extraTransfers: 0,
        co2Factor: 0.98,
        transitSpeedMultiplier: 1.02,
        operationalSummary: 'Vagón cisterna / ISO-Tank ferroviario · Trasvase controlado: 14 h',
      };
    }
    if (mode === 'road') {
      return {
        effectiveLoadType: 'LIQUID_BULK',
        dwellHours: options.isDrayage ? 1.5 : 2.5,
        extraTransfers: 0,
        co2Factor: 1.03,
        transitSpeedMultiplier: 1.0,
        operationalSummary: options.isDrayage
          ? 'Acarreo en cisterna / chasis ISO-Tank a terminal'
          : 'Camión cisterna dedicado puerta a puerta (bombeo: 2,5 h)',
      };
    }
  }

  if (effectiveLoad === 'BREAKBULK') {
    if (mode === 'sea') {
      return {
        effectiveLoadType: 'BREAKBULK',
        dwellHours: 64,
        extraTransfers: 0,
        co2Factor: 1.08,
        transitSpeedMultiplier: 1.06,
        operationalSummary: 'Carga general Breakbulk / Proyecto · Trincaje y grúa muelle: 64 h',
      };
    }
    if (mode === 'rail') {
      return {
        effectiveLoadType: 'BREAKBULK',
        dwellHours: 18,
        extraTransfers: 0,
        co2Factor: 1.06,
        transitSpeedMultiplier: 1.05,
        operationalSummary: 'Plataforma ferroviaria abierta / carga pesada suelta: 18 h',
      };
    }
    if (mode === 'road') {
      return {
        effectiveLoadType: 'BREAKBULK',
        dwellHours: options.isDrayage ? 2.0 : 3.5,
        extraTransfers: 0,
        co2Factor: 1.12,
        transitSpeedMultiplier: 1.08,
        operationalSummary: options.isDrayage
          ? 'Acarreo especial en góndola / plataforma a muelle'
          : 'Plataforma abierta / góndola Breakbulk directa (trincaje: 3,5 h)',
      };
    }
  }

  if (effectiveLoad === 'RORO') {
    if (mode === 'sea') {
      return {
        effectiveLoadType: 'RORO',
        dwellHours: 14,
        extraTransfers: 0,
        co2Factor: 1.05,
        transitSpeedMultiplier: 0.94,
        operationalSummary: 'Buque Ro-Ro / Autopista del Mar · Embarque rápido por rampa: 14 h',
      };
    }
    if (mode === 'rail') {
      return {
        effectiveLoadType: 'RORO',
        dwellHours: 8,
        extraTransfers: 0,
        co2Factor: 0.98,
        transitSpeedMultiplier: 0.98,
        operationalSummary: 'Autopista ferroviaria / vagón porta-vehículos: 8 h',
      };
    }
    if (mode === 'road') {
      return {
        effectiveLoadType: 'RORO',
        dwellHours: options.isDrayage ? 0.8 : 1.2,
        extraTransfers: 0,
        co2Factor: 1.02,
        transitSpeedMultiplier: 1.0,
        operationalSummary: options.isDrayage
          ? 'Acceso directo por rampa de carga rodada a terminal Ro-Ro'
          : 'Semirremolque / Portavehículos directo en rampa (1,2 h)',
      };
    }
  }

  if (mode === 'road') {
    if (options.isDrayage) {
      return {
        effectiveLoadType: effectiveLoad,
        dwellHours: effectiveLoad === 'FTL' ? 1.0 : 2.5,
        extraTransfers: 0,
        co2Factor: effectiveLoad === 'FTL' ? 1.0 : 1.08,
        transitSpeedMultiplier: 1.0,
        operationalSummary:
          effectiveLoad === 'FTL'
            ? 'Acarreo de contenedor/unidad completa'
            : 'Acarreo de grupaje hacia plataforma',
      };
    }

    if (effectiveLoad === 'FTL') {
      return {
        effectiveLoadType: 'FTL',
        dwellHours: 1.5,
        extraTransfers: 0,
        co2Factor: 1.0,
        transitSpeedMultiplier: 1.0,
        operationalSummary: 'Camión completo FTL directo (carga/descarga: 1,5 h)',
      };
    }

    const crossDockTransfers = distanceKm > 250 ? 2 : distanceKm > 80 ? 1 : 0;
    const crossDockHours = crossDockTransfers === 2 ? 12 : crossDockTransfers === 1 ? 6 : 2;
    return {
      effectiveLoadType: 'LTL',
      dwellHours: crossDockHours,
      extraTransfers: crossDockTransfers,
      co2Factor: 1.18,
      transitSpeedMultiplier: 1.04,
      operationalSummary:
        crossDockTransfers > 0
          ? `Grupaje LTL con ${crossDockTransfers} paso(s) por plataforma cross-dock (+${crossDockHours} h)`
          : 'Grupaje LTL regional',
    };
  }

  if (mode === 'rail') {
    if (effectiveLoad === 'FCL') {
      return {
        effectiveLoadType: 'FCL',
        dwellHours: 10,
        extraTransfers: 0,
        co2Factor: 1.0,
        transitSpeedMultiplier: 1.0,
        operationalSummary: 'Unidad intermodal completa FCL · Manipulación en terminal: 10 h',
      };
    }
    return {
      effectiveLoadType: 'LCL',
      dwellHours: 22,
      extraTransfers: 1,
      co2Factor: 1.15,
      transitSpeedMultiplier: 1.04,
      operationalSummary: 'Grupaje ferroviario LCL · Consolidación en terminal: 22 h',
    };
  }

  if (mode === 'sea') {
    if (effectiveLoad === 'FCL') {
      return {
        effectiveLoadType: 'FCL',
        dwellHours: 48,
        extraTransfers: 0,
        co2Factor: 1.0,
        transitSpeedMultiplier: 1.0,
        operationalSummary: 'Contenedor completo FCL (CY/CY) · Escala y despacho portuario: 48 h',
      };
    }
    return {
      effectiveLoadType: 'LCL',
      dwellHours: 96,
      extraTransfers: 2,
      co2Factor: 1.22,
      transitSpeedMultiplier: 1.0,
      operationalSummary: 'Grupaje marítimo LCL · Consolidación CFS origen/destino: 96 h',
    };
  }

  if (effectiveLoad === 'AIR_EXPRESS') {
    return {
      effectiveLoadType: 'AIR_EXPRESS',
      dwellHours: 8,
      extraTransfers: 0,
      co2Factor: 1.06,
      transitSpeedMultiplier: 1.0,
      operationalSummary: 'Air Express prioritario · Aceptación y despacho: 8 h',
    };
  }
  return {
    effectiveLoadType: effectiveLoad,
    dwellHours: 16,
    extraTransfers: 0,
    co2Factor: 1.0,
    transitSpeedMultiplier: 1.0,
    operationalSummary: 'Carga aérea consolidada · Aceptación, ULD y aduana: 16 h',
  };
}

export function computeChargeableWeightKg(weightKg: number, volumeM3: number, mode: LegMode): number {
  const safeWeight = Math.max(weightKg, 100);
  const safeVol = Math.max(volumeM3, 0.5);
  const factor = mode === 'air' ? 166.67 : mode === 'sea' ? 1000 : 333;
  return Math.round(Math.max(safeWeight, safeVol * factor));
}

export function estimateLegCostAndCo2(
  mode: LegMode,
  distanceKm: number,
  cargo: CargoSpec,
  options: { tollEur?: number; isDrayage?: boolean; co2FactorOverride?: number } = {}
): {
  costEur: number;
  co2Kg: number;
} {
  const params = MODE_PARAMS[mode];
  const cargoMeta = CARGO_TYPE_META[cargo.cargoType];
  const actualTonnes = Math.max(cargo.weightKg, 100) / 1000;
  const rawChargeableTonnes = computeChargeableWeightKg(cargo.weightKg, cargo.volumeM3, mode) / 1000;

  const profile = getLoadOperationalProfile(mode, cargo, distanceKm, {
    isDrayage: options.isDrayage,
  });
  const effectiveLoad = profile.effectiveLoadType;

  // Differentiate pricing strictly by container/load modality:
  // - FCL / FTL: pays for dedicated container/vehicle capacity floor + equipment handling
  // - LCL / LTL: pays per chargeable weight/measure (W/M) + higher consolidation tariff
  // - AIR_EXPRESS: pays IATA volumetric weight + priority express surcharge
  let billableTonnes = rawChargeableTonnes;
  let modalityMultiplier = 1.0;
  let extraLoadHandlingEur = 0;

  if (effectiveLoad === 'FCL') {
    const minContainerTonnes = mode === 'sea' ? 14.5 : 13.0;
    const containerUnits = Math.max(
      1,
      Math.ceil(cargo.volumeM3 / 64),
      Math.ceil(cargo.weightKg / 25000)
    );
    billableTonnes = Math.max(rawChargeableTonnes, minContainerTonnes * containerUnits);
    modalityMultiplier = 0.88;
    extraLoadHandlingEur = options.isDrayage ? 45 : mode === 'sea' ? 185 * containerUnits : 95 * containerUnits;
  } else if (effectiveLoad === 'FTL') {
    const truckCount = Math.max(
      1,
      Math.ceil(cargo.volumeM3 / 82),
      Math.ceil(cargo.weightKg / 24500)
    );
    billableTonnes = Math.max(rawChargeableTonnes, 14.0 * truckCount);
    modalityMultiplier = 0.92;
    extraLoadHandlingEur = options.isDrayage ? 20 : 60 * truckCount;
  } else if (effectiveLoad === 'DRY_BULK') {
    billableTonnes = Math.max(actualTonnes, mode === 'sea' ? 18.0 : 16.0);
    modalityMultiplier = mode === 'sea' ? 0.72 : mode === 'rail' ? 0.78 : 0.96;
    extraLoadHandlingEur = options.isDrayage ? 35 : mode === 'sea' ? 240 : 110;
  } else if (effectiveLoad === 'LIQUID_BULK') {
    billableTonnes = Math.max(actualTonnes, 16.0);
    modalityMultiplier = mode === 'sea' ? 0.86 : 1.06;
    extraLoadHandlingEur = options.isDrayage ? 55 : mode === 'sea' ? 290 : 145;
  } else if (effectiveLoad === 'BREAKBULK') {
    billableTonnes = Math.max(rawChargeableTonnes, 14.0);
    modalityMultiplier = 1.34;
    extraLoadHandlingEur = options.isDrayage ? 95 : mode === 'sea' ? 420 : 210;
  } else if (effectiveLoad === 'RORO') {
    const unitCount = Math.max(1, Math.ceil(cargo.volumeM3 / 75), Math.ceil(cargo.weightKg / 24000));
    billableTonnes = Math.max(rawChargeableTonnes, 13.5 * unitCount);
    modalityMultiplier = mode === 'sea' ? 1.12 : 0.96;
    extraLoadHandlingEur = options.isDrayage ? 30 : mode === 'sea' ? 140 * unitCount : 75 * unitCount;
  } else if (effectiveLoad === 'LCL') {
    billableTonnes = rawChargeableTonnes;
    modalityMultiplier = 1.32;
    extraLoadHandlingEur = options.isDrayage ? 35 : 145;
  } else if (effectiveLoad === 'LTL') {
    billableTonnes = rawChargeableTonnes;
    modalityMultiplier = 1.28;
    extraLoadHandlingEur = options.isDrayage ? 25 : 65 + profile.extraTransfers * 40;
  } else if (effectiveLoad === 'AIR_EXPRESS') {
    billableTonnes = rawChargeableTonnes;
    modalityMultiplier = 1.24;
    extraLoadHandlingEur = 180;
  }

  const scaleDiscount =
    billableTonnes >= 18 ? 0.74 : billableTonnes >= 10 ? 0.86 : billableTonnes >= 3 ? 0.96 : 1.12;

  const distanceComponent =
    distanceKm *
    billableTonnes *
    params.baseEurPerTonneKm *
    scaleDiscount *
    modalityMultiplier *
    cargoMeta.costMultiplier;

  const handling = (options.isDrayage ? 65 : params.fixedHandlingEur) + extraLoadHandlingEur;
  const toll = options.tollEur ?? 0;

  const rawCost = Math.max(
    options.isDrayage ? 110 : params.minChargeEur,
    handling + distanceComponent + toll
  );

  const loadCo2Factor = options.co2FactorOverride ?? profile.co2Factor;

  const co2Kg =
    (distanceKm * actualTonnes * params.co2GramsPerTonneKm * cargoMeta.co2Multiplier * loadCo2Factor) /
    1000;

  return {
    costEur: Math.round(rawCost),
    co2Kg: Math.round(co2Kg * 10) / 10,
  };
}

export interface HgvScheduleBreakdown {
  drivingHours: number;
  restHours: number;
  totalHours: number;
  breaks45mCount: number;
  dailyRestCount: number;
  weeklyRestCount: number;
  summaryText: string;
}

/**
 * Chronological EU Regulation (EC) No 561/2006 HGV driving & mandatory rest planner:
 * - Adjusts passenger route speed to governed heavy-truck cruising limit (~80 km/h motorway avg)
 * - Enforces 45 min break every 4.5 h of continuous driving (not double-counted at end of shift)
 * - Enforces 9 h daily driving (up to 10 h twice per week) + 11 h daily rest
 * - Enforces 56 h weekly driving cap + 45 h weekly rest
 */
export function calculateHgvTransitHours(
  baseGoogleDriveHours: number,
  truckProfile: boolean,
  speedMultiplier = 1.0,
  distanceKm = 0
): HgvScheduleBreakdown {
  let drivingHours = baseGoogleDriveHours * speedMultiplier;

  if (truckProfile) {
    if (distanceKm > 0 && baseGoogleDriveHours > 0) {
      const carAvgSpeedKmh = distanceKm / baseGoogleDriveHours;
      // On fast motorways (>85 km/h car avg), a 40t truck governed at 90 km/h averages ~78-80 km/h
      const truckAvgSpeedKmh =
        carAvgSpeedKmh > 85
          ? Math.min(80, carAvgSpeedKmh * 0.78)
          : carAvgSpeedKmh * 0.92;
      drivingHours = (distanceKm / Math.max(25, truckAvgSpeedKmh)) * speedMultiplier;
    } else {
      drivingHours = baseGoogleDriveHours * 1.18 * speedMultiplier;
    }
  }

  if (!truckProfile || drivingHours <= 4.5) {
    const roundedDrive = round1(drivingHours);
    return {
      drivingHours: roundedDrive,
      restHours: 0,
      totalHours: roundedDrive,
      breaks45mCount: 0,
      dailyRestCount: 0,
      weeklyRestCount: 0,
      summaryText: `Conducción continua: ${formatSimpleHours(roundedDrive)} (sin pausas obligatorias)`,
    };
  }

  let remaining = drivingHours;
  let breaks45mCount = 0;
  let dailyRestCount = 0;
  let weeklyRestCount = 0;
  let dayIndexInWeek = 0;
  let weeklyDriven = 0;

  // Simulate shift by shift chronologically
  while (remaining > 0.05) {
    const allowedToday = dayIndexInWeek < 2 ? 10 : 9;
    const maxBeforeWeekly = Math.max(0, 56 - weeklyDriven);
    const shiftDrive = Math.min(remaining, allowedToday, maxBeforeWeekly);

    // Within a single shift (> 4.5h), driver must take a 45m break
    if (shiftDrive > 4.5) {
      breaks45mCount += 1;
      // On a 10h extended shift, a 2nd 45m break is needed after 9h if remaining > 0
      if (shiftDrive > 9.05) {
        breaks45mCount += 1;
      }
    }

    remaining -= shiftDrive;
    weeklyDriven += shiftDrive;
    dayIndexInWeek += 1;

    if (remaining > 0.05) {
      if (dayIndexInWeek >= 6 || weeklyDriven >= 55.9) {
        weeklyRestCount += 1;
        dayIndexInWeek = 0;
        weeklyDriven = 0;
      } else {
        dailyRestCount += 1;
      }
    }
  }

  const restHours = breaks45mCount * 0.75 + dailyRestCount * 11 + weeklyRestCount * 45;
  const roundedDrive = round1(drivingHours);
  const roundedRest = round1(restHours);

  const parts: string[] = [`Conducción camión: ${formatSimpleHours(roundedDrive)}`];
  if (breaks45mCount > 0) parts.push(`${breaks45mCount} pausa(s) de 45 min`);
  if (dailyRestCount > 0) parts.push(`${dailyRestCount} descanso(s) diario(s) de 11 h`);
  if (weeklyRestCount > 0) parts.push(`${weeklyRestCount} descanso semanal de 45 h`);

  return {
    drivingHours: roundedDrive,
    restHours: roundedRest,
    totalHours: round1(roundedDrive + roundedRest),
    breaks45mCount,
    dailyRestCount,
    weeklyRestCount,
    summaryText: parts.join(' · '),
  };
}

function formatSimpleHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (m === 0) return `${h} h`;
  if (m === 60) return `${h + 1} h`;
  return `${h} h ${m} min`;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatContainerEquivalent(
  weightKg: number,
  volumeM3: number,
  loadType: ShipmentLoadType = 'auto'
): string {
  if (loadType === 'DRY_BULK') {
    const tonnes = Math.round((weightKg / 1000) * 10) / 10;
    return `Granel sólido · ${tonnes.toLocaleString('es-ES')} t en bodega / tolva / bañera`;
  }
  if (loadType === 'LIQUID_BULK') {
    const tanks = Math.max(1, Math.ceil(volumeM3 / 26), Math.ceil(weightKg / 24000));
    return `${tanks} × Cisterna / ISO-Tank (${volumeM3} m³ líquidos)`;
  }
  if (loadType === 'BREAKBULK') {
    return 'Carga general Breakbulk / Proyecto OOG sobre muelle o góndola';
  }
  if (loadType === 'RORO') {
    const units = Math.max(1, Math.ceil(volumeM3 / 75), Math.ceil(weightKg / 24000));
    return `${units} × Unidad(es) rodada(s) en rampa Ro-Ro`;
  }
  if (loadType === 'LCL') return 'Grupaje marítimo / rail (LCL)';
  if (loadType === 'LTL') return 'Carga parcial paletizada (LTL)';
  if (loadType === 'AIR_EXPRESS') return 'Contenedor ULD / Carga aérea prioritaria';
  if (loadType === 'FCL') {
    if (volumeM3 <= 33 && weightKg <= 22000) return "1 × Contenedor 20' FCL";
    if (volumeM3 <= 68 && weightKg <= 26000) return "1 × Contenedor 40' FCL";
    const count40 = Math.max(Math.ceil(volumeM3 / 67), Math.ceil(weightKg / 26000));
    return `${count40} × Contenedores 40' FCL`;
  }
  if (loadType === 'FTL') {
    const trucks = Math.max(1, Math.ceil(volumeM3 / 82), Math.ceil(weightKg / 24500));
    return `${trucks} × Tráiler completo FTL`;
  }
  if (volumeM3 <= 1.8 && weightKg <= 1200) return 'Carga consolidada / Paquetería paletizada';
  if (volumeM3 <= 15 && weightKg <= 10000) return 'Carga parcial (LTL / LCL)';
  if (volumeM3 <= 33 && weightKg <= 22000) return "1 × Contenedor 20' / Semirremolque parcial";
  if (volumeM3 <= 68 && weightKg <= 26000) return "1 × Contenedor 40' / Tráiler FTL";
  const count40 = Math.max(Math.ceil(volumeM3 / 67), Math.ceil(weightKg / 26000));
  return `${count40} × Contenedores 40' / FTL`;
}
