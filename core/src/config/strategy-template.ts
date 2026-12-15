export const PORTABLE_SETTINGS = [
    'plantingStrategy', 'preferredSeedId', 'automation', 'intervals', 'friendQuietHours',
    'stealDelaySeconds', 'plantOrderRandom', 'plantDelaySeconds',
    'fertilizerBuyOrganicCount', 'fertilizerBuyOrganicThresholdHours',
    'fertilizerBuyNormalCount', 'fertilizerBuyNormalThresholdHours', 'fertilizerBuyCheckIntervalMinutes',
    'emailClaimHour', 'bagSeedPriority', 'bagSeedMultiLandReservationEnabled', 'bagSeedLandTypes',
    'bagSeedFallbackStrategy', 'autoAcceptFriendMinLevel', 'autoAcceptRequireOwnLevel',
    'autoAcceptHarvestStealEnabled', 'autoAcceptHarvestStealHarvest', 'autoAcceptHarvestStealSteal',
] as const;

const TEMPLATE_KIND = 'qq-farm-strategy';
const TEMPLATE_VERSION = 1;
const ACCOUNT_PET_KEYS = new Set(['pet_guard_dog_id', 'pet_maturity_guard']);

function portableSettings(input: Record<string, unknown>): Record<string, unknown> {
    const output: Record<string, unknown> = {};
    for (const key of PORTABLE_SETTINGS) {
        if (!Object.hasOwn(input, key)) continue;
        const value = input[key];
        if (key !== 'automation') {
            output[key] = value;
        } else if (value && typeof value === 'object' && !Array.isArray(value)) {
            const { DEFAULT_ACCOUNT_CONFIG } = require('../models/store/shared-state');
            output[key] = Object.fromEntries(Object.entries(value)
                .filter(([name]) => !ACCOUNT_PET_KEYS.has(name) && Object.hasOwn(DEFAULT_ACCOUNT_CONFIG.automation, name)));
        }
    }
    return output;
}

export function exportStrategyTemplate(snapshot: Record<string, unknown>) {
    return { kind: TEMPLATE_KIND, version: TEMPLATE_VERSION, settings: portableSettings(snapshot) };
}

export function readStrategyTemplate(input: any): Record<string, unknown> | null {
    if (input?.kind !== TEMPLATE_KIND || input.version !== TEMPLATE_VERSION || !input.settings
        || typeof input.settings !== 'object' || Array.isArray(input.settings)) return null;
    const settings = portableSettings(input.settings);
    return Object.keys(settings).length ? settings : null;
}
