const animals: typeof import('../gameConfig/ranch/MCAnimalConfig.json') = JSON.parse(require('node:fs').readFileSync(require('./runtime-paths').getResourcePath('gameConfig', 'ranch/MCAnimalConfig.json'), 'utf8'));
const mutations: typeof import('../gameConfig/ranch/MCAnimalMutation.json') = JSON.parse(require('node:fs').readFileSync(require('./runtime-paths').getResourcePath('gameConfig', 'ranch/MCAnimalMutation.json'), 'utf8'));

export const animalMap = new Map(animals.map(row => [row.id, row]));
export const cubMap = new Map([
    ...animals.map(row => [row.cub_item_id, { ...row, giantCubItemId: 0 }] as const),
    ...mutations.map(row => [row.giant_cub_item_id, { ...animalMap.get(row.animal_id)!, giantCubItemId: row.giant_cub_item_id }] as const),
]);
