/**
 * Groups the abc/ category folders into world regions.
 *
 * The categories are country adjectives ("ghanaian", "south african"), which
 * makes for a flat alphabetical list of 40-odd folders in the files dialog —
 * fine to search, hopeless to browse. This map adds the missing middle layer so
 * the dialog can ask "which part of the world?" before "which country?".
 *
 * Anything not listed here falls into the last region automatically, so adding
 * a new folder under abc/ never breaks the dialog — it just lands in "Other"
 * until it is classified below.
 */
class RegionMap {
    /**
     * Ordered regions. `accent` is a hue used for the header's colour bar, so
     * regions stay distinguishable in both light and dark themes.
     */
    static REGIONS = [
        {
            id: 'europe',
            label: 'Europe',
            accent: 210,
            categories: [
                'albanian', 'austrian', 'bosnian', 'breton', 'bulgarian', 'catalan', 'cornish', 'czech', 'danish', 'dutch',
                'english', 'finnish', 'french', 'galician', 'georgian', 'german', 'greek',
                'hungarian', 'irish', 'italian', 'klezmer', 'lithuanian', 'macedonian',
                'maltese', 'manx', 'norwegian', 'occitan', 'polish', 'portuguese',
                'romanian', 'russian', 'scottish', 'serbian', 'slovenian',
                'spanish', 'swedish', 'swiss', 'ukrainian', 'welsh', 'yiddish',
            ],
        },
        {
            id: 'africa',
            label: 'Africa',
            accent: 35,
            categories: [
                'algerian', 'congolese', 'egyptian', 'ghanaian', 'kenyan', 'moroccan',
                'namibian', 'south african', 'tanzanian', 'ugandan', 'zambian',
                'zimbabwean',
            ],
        },
        {
            id: 'middle-east',
            label: 'Middle East',
            accent: 300,
            categories: ['armenian', 'iranian', 'israeli', 'turkish'],
        },
        {
            id: 'asia',
            label: 'Asia',
            accent: 0,
            categories: [
                'afghan', 'bangladeshi', 'chinese', 'hong kong', 'indian', 'indonesian', 'japanese', 'kazakh', 'korean', 'mongolian', 'pakistani',
                'philippine', 'thai', 'vietnamese',
            ],
        },
        {
            id: 'americas',
            label: 'Americas',
            accent: 145,
            categories: [
                'american', 'argentine', 'bolivian', 'brazilian', 'cajun', 'canadian',
                'cuban', 'inuit', 'jamaican', 'latino', 'mexican', 'peruvian', 'venezuelan',
                'puerto rican', 'trinidadian', 'uruguayan'
            ],
        },
        {
            id: 'oceania',
            label: 'Oceania',
            accent: 185,
            categories: ['australian', 'fijian', 'hawaiian', 'maori'],
        },
        {
            id: 'classical',
            label: 'Classical',
            accent: 265,
            categories: ['bartok', 'classical', 'dvorak'],
        },
        { id: 'film', label: 'Film', accent: 330, genre: true, categories: ['film'] },
        { id: 'tv', label: 'TV', accent: 55, genre: true, categories: ['tv'] },
        { id: 'jazz', label: 'Jazz', accent: 240, genre: true, categories: ['jazz'] },
        { id: 'pop', label: 'Pop', accent: 15, genre: true, categories: ['pop'] },
        {
            // Catch-all: whatever has no region of its own, plus anything unclassified
            id: 'other',
            label: 'Other',
            accent: 0,
            muted: true,
            categories: ['practice', 'shanty', 'unsorted'],
        },
    ];

    /** @returns {Object<string, string>} category name -> region id */
    static get lookup() {
        if (!this._lookup) {
            this._lookup = {};
            this.REGIONS.forEach(region => {
                region.categories.forEach(category => {
                    this._lookup[category] = region.id;
                });
            });
        }
        return this._lookup;
    }

    /**
     * The region a category belongs to, defaulting to the last one.
     *
     * Categories are paths, not plain names — abc/ nests in places
     * ("classical/bach/inventions", "pop/game") — so only the top folder
     * decides the region.
     *
     * @param {string} category - Folder path under abc/
     * @returns {Object} The region descriptor
     */
    static regionFor(category) {
        const top = category.toLowerCase().split('/')[0];
        const id = this.lookup[top];
        return this.REGIONS.find(r => r.id === id) || this.REGIONS[this.REGIONS.length - 1];
    }

    /**
     * Buckets a list of category names into regions, preserving region order
     * and dropping regions that ended up empty.
     * @param {string[]} categories - Folder names under abc/
     * @returns {Array<{region: Object, categories: string[]}>}
     */
    static group(categories) {
        const buckets = new Map(this.REGIONS.map(r => [r.id, []]));

        categories.forEach(category => {
            buckets.get(this.regionFor(category).id).push(category);
        });

        return this.REGIONS
            .map(region => ({ region, categories: buckets.get(region.id).sort() }))
            .filter(entry => entry.categories.length > 0);
    }
}
