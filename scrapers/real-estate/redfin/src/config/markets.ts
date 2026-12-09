/**
 * Metro table: a user-facing location ("Miami, FL") → the market identity and the
 * geographic window used to collect listings for that metro.
 *
 * Only metros listed here are supported. An unsupported location fails fast with a
 * clear message instead of quietly returning data for the wrong area.
 */

export interface MarketBounds {
    west: number;
    east: number;
    south: number;
    north: number;
}

export interface MarketDef {
    /** Market identity used for this metro. */
    market: string;
    /** Human-readable label shown in logs and on every row. */
    label: string;
    /** Geographic window covered for this metro. */
    bounds: MarketBounds;
}

interface MarketRow {
    /** Aliases that identify this metro (matched on the user's input). */
    match: RegExp;
    def: MarketDef;
}

const METROS: MarketRow[] = [
    { match: /\baustin\b/i, def: { market: 'austin', label: 'Austin, TX', bounds: { west: -98.05, east: -97.45, south: 30.05, north: 30.55 } } },
    { match: /\bmiami\b|\bfort lauderdale\b|\bhialeah\b/i, def: { market: 'miami', label: 'Miami, FL', bounds: { west: -80.45, east: -80.05, south: 25.6, north: 25.95 } } },
    { match: /\bnew york\b|\bnyc\b|\bmanhattan\b|\bbrooklyn\b|\bqueens\b|\bbronx\b|\bstaten island\b/i, def: { market: 'newyork', label: 'New York, NY', bounds: { west: -74.1, east: -73.7, south: 40.55, north: 40.92 } } },
    { match: /\blos angeles\b|\bhollywood\b|\bsanta monica\b|\bglendale, ca\b/i, def: { market: 'losangeles', label: 'Los Angeles, CA', bounds: { west: -118.55, east: -118.1, south: 33.9, north: 34.2 } } },
    { match: /\bchicago\b|\bevanston\b|\boak park\b/i, def: { market: 'chicago', label: 'Chicago, IL', bounds: { west: -87.85, east: -87.5, south: 41.75, north: 42.05 } } },
    { match: /\bsan francisco\b|\bsf\b|\boakland\b|\bberkeley\b/i, def: { market: 'sanfrancisco', label: 'San Francisco, CA', bounds: { west: -122.52, east: -122.35, south: 37.7, north: 37.82 } } },
    { match: /\bseattle\b|\bbellevue\b|\btacoma\b/i, def: { market: 'seattle', label: 'Seattle, WA', bounds: { west: -122.45, east: -122.2, south: 47.5, north: 47.75 } } },
    { match: /\bdenver\b|\baurora, co\b/i, def: { market: 'denver', label: 'Denver, CO', bounds: { west: -105.1, east: -104.85, south: 39.65, north: 39.85 } } },
    { match: /\bdallas\b|\bplano\b|\bgarland\b|\birving\b/i, def: { market: 'dallas', label: 'Dallas, TX', bounds: { west: -96.95, east: -96.6, south: 32.7, north: 33.0 } } },
    { match: /\bhouston\b|\bkaty\b|\bsugar land\b/i, def: { market: 'houston', label: 'Houston, TX', bounds: { west: -95.7, east: -95.2, south: 29.6, north: 30.0 } } },
    { match: /\batlanta\b|\bsandy springs\b|\bmarietta\b/i, def: { market: 'atlanta', label: 'Atlanta, GA', bounds: { west: -84.55, east: -84.25, south: 33.65, north: 33.9 } } },
    { match: /\bphoenix\b|\bscottsdale\b|\bmesa\b|\btempe\b|\bchandler\b/i, def: { market: 'phoenix', label: 'Phoenix, AZ', bounds: { west: -112.2, east: -111.9, south: 33.3, north: 33.6 } } },
    { match: /\bboston\b|\bcambridge\b|\bquincy, ma\b/i, def: { market: 'boston', label: 'Boston, MA', bounds: { west: -71.2, east: -70.95, south: 42.25, north: 42.45 } } },
    { match: /\bphiladelphia\b|\bphilly\b/i, def: { market: 'philadelphia', label: 'Philadelphia, PA', bounds: { west: -75.25, east: -75.05, south: 39.9, north: 40.05 } } },
    { match: /\blas vegas\b|\bhenderson\b|\bvegas\b/i, def: { market: 'lasvegas', label: 'Las Vegas, NV', bounds: { west: -115.35, east: -115.05, south: 36.05, north: 36.3 } } },
    { match: /\bnashville\b|\bmurfreesboro\b/i, def: { market: 'nashville', label: 'Nashville, TN', bounds: { west: -86.95, east: -86.65, south: 36.05, north: 36.25 } } },
    { match: /\bportland\b|\bbeaverton\b|\bgresham\b/i, def: { market: 'portland', label: 'Portland, OR', bounds: { west: -122.8, east: -122.55, south: 45.45, north: 45.6 } } },
    { match: /\bsan diego\b|\bchula vista\b/i, def: { market: 'sandiego', label: 'San Diego, CA', bounds: { west: -117.3, east: -117.05, south: 32.65, north: 32.9 } } },
    { match: /\bwashington\b|\bdistrict of columbia\b|\bdc\b|\barlington, va\b|\balexandria\b/i, def: { market: 'dc', label: 'Washington, DC', bounds: { west: -77.15, east: -76.9, south: 38.8, north: 39.0 } } },
    { match: /\bsan antonio\b/i, def: { market: 'sanantonio', label: 'San Antonio, TX', bounds: { west: -98.65, east: -98.35, south: 29.35, north: 29.6 } } },
    { match: /\bsacramento\b|\belk grove\b|\broseville\b/i, def: { market: 'sacramento', label: 'Sacramento, CA', bounds: { west: -121.56, east: -121.35, south: 38.48, north: 38.66 } } },
    { match: /\bst\.? louis\b|\bst charles, mo\b/i, def: { market: 'stlouis', label: 'St. Louis, MO', bounds: { west: -90.42, east: -90.15, south: 38.53, north: 38.75 } } },
    { match: /\bcharlotte\b|\bconcord, nc\b|\bgastonia\b/i, def: { market: 'charlotte', label: 'Charlotte, NC', bounds: { west: -80.98, east: -80.7, south: 35.1, north: 35.36 } } },
    { match: /\borlando\b|\bkissimmee\b|\bsanford, fl\b/i, def: { market: 'orlando', label: 'Orlando, FL', bounds: { west: -81.5, east: -81.25, south: 28.4, north: 28.66 } } },
    { match: /\btampa\b|\bclearwater\b|\bsaint petersburg, fl\b/i, def: { market: 'tampa', label: 'Tampa, FL', bounds: { west: -82.62, east: -82.35, south: 27.85, north: 28.1 } } },
    { match: /\bdetroit\b|\bwarren, mi\b|\bsterling heights\b/i, def: { market: 'detroit', label: 'Detroit, MI', bounds: { west: -83.3, east: -82.9, south: 42.25, north: 42.5 } } },
    { match: /\bminneapolis\b|\bsaint paul\b|\bst\.? paul, mn\b|\bbloomington, mn\b/i, def: { market: 'minneapolis', label: 'Minneapolis, MN', bounds: { west: -93.4, east: -93.15, south: 44.85, north: 45.1 } } },
    { match: /\briverside\b|\binland empire\b|\bsan bernardino\b|\bcorona, ca\b/i, def: { market: 'riverside', label: 'Riverside, CA', bounds: { west: -117.6, east: -117.2, south: 33.85, north: 34.1 } } },
    { match: /\bbaltimore\b|\bdundalk\b|\btowson\b/i, def: { market: 'baltimore', label: 'Baltimore, MD', bounds: { west: -76.75, east: -76.5, south: 39.2, north: 39.4 } } },
    { match: /\bcolumbus, oh\b|\bdublin, oh\b|\bwesterville\b/i, def: { market: 'columbus', label: 'Columbus, OH', bounds: { west: -83.1, east: -82.85, south: 39.9, north: 40.1 } } },
    { match: /\bindianapolis\b|\bcarmel, in\b|\bfishers\b/i, def: { market: 'indianapolis', label: 'Indianapolis, IN', bounds: { west: -86.3, east: -86.05, south: 39.65, north: 39.92 } } },
    { match: /\bcleveland\b|\blakewood, oh\b|\bparma\b/i, def: { market: 'cleveland', label: 'Cleveland, OH', bounds: { west: -81.8, east: -81.55, south: 41.38, north: 41.6 } } },
    { match: /\bkansas city\b|\boverland park\b|\bblue springs\b/i, def: { market: 'kansascity', label: 'Kansas City, MO', bounds: { west: -94.7, east: -94.45, south: 38.95, north: 39.2 } } },
    { match: /\braleigh\b|\bcary, nc\b|\bdurham\b/i, def: { market: 'raleigh', label: 'Raleigh, NC', bounds: { west: -78.78, east: -78.55, south: 35.7, north: 35.9 } } },
    { match: /\bsalt lake\b|\bsandy, ut\b|\bwest valley\b/i, def: { market: 'saltlakecity', label: 'Salt Lake City, UT', bounds: { west: -112.0, east: -111.8, south: 40.65, north: 40.85 } } },
    { match: /\bmilwaukee\b|\bwaukesha\b|\bwest allis\b/i, def: { market: 'milwaukee', label: 'Milwaukee, WI', bounds: { west: -88.05, east: -87.85, south: 42.95, north: 43.12 } } },
    { match: /\bjacksonville\b|\borange park\b/i, def: { market: 'jacksonville', label: 'Jacksonville, FL', bounds: { west: -81.78, east: -81.5, south: 30.2, north: 30.42 } } },
    { match: /\boklahoma city\b|\bedmond\b|\bnorman\b/i, def: { market: 'oklahomacity', label: 'Oklahoma City, OK', bounds: { west: -97.65, east: -97.4, south: 35.4, north: 35.6 } } },
    { match: /\bmemphis\b|\bgermantown, tn\b|\bcollierville\b/i, def: { market: 'memphis', label: 'Memphis, TN', bounds: { west: -90.1, east: -89.85, south: 35.05, north: 35.25 } } },
    { match: /\blouisville\b|\bjeffersontown\b/i, def: { market: 'louisville', label: 'Louisville, KY', bounds: { west: -85.85, east: -85.6, south: 38.15, north: 38.35 } } },
    { match: /\brichmond, va\b|\bhenrico\b|\bchesterfield, va\b/i, def: { market: 'richmond', label: 'Richmond, VA', bounds: { west: -77.58, east: -77.35, south: 37.48, north: 37.65 } } },
    { match: /\bnew orleans\b|\bmetairie\b|\bkenner\b/i, def: { market: 'neworleans', label: 'New Orleans, LA', bounds: { west: -90.2, east: -89.95, south: 29.9, north: 30.05 } } },
    { match: /\bbuffalo\b|\bcheektowaga\b|\bamherst, ny\b/i, def: { market: 'buffalo', label: 'Buffalo, NY', bounds: { west: -78.95, east: -78.75, south: 42.85, north: 43.0 } } },
    { match: /\bhartford\b|\bwest hartford\b|\bnew britain\b/i, def: { market: 'hartford', label: 'Hartford, CT', bounds: { west: -72.75, east: -72.6, south: 41.7, north: 41.85 } } },
    { match: /\bprovidence\b|\bpawtucket\b|\bcranston\b/i, def: { market: 'providence', label: 'Providence, RI', bounds: { west: -71.5, east: -71.35, south: 41.75, north: 41.9 } } },
    { match: /\btucson\b|\bmarana\b|\borahuita\b/i, def: { market: 'tucson', label: 'Tucson, AZ', bounds: { west: -111.05, east: -110.8, south: 32.15, north: 32.35 } } },
    { match: /\bfresno\b|\bclovis, ca\b/i, def: { market: 'fresno', label: 'Fresno, CA', bounds: { west: -119.85, east: -119.7, south: 36.7, north: 36.85 } } },
    { match: /\bomaha\b|\bbellevue, ne\b|\bpapillion\b/i, def: { market: 'omaha', label: 'Omaha, NE', bounds: { west: -96.05, east: -95.9, south: 41.2, north: 41.35 } } },
    { match: /\balbuquerque\b|\brio rancho\b/i, def: { market: 'albuquerque', label: 'Albuquerque, NM', bounds: { west: -106.7, east: -106.5, south: 35.05, north: 35.2 } } },
    { match: /\bhonolulu\b|\bkailua, hi\b|\bpearl city\b/i, def: { market: 'honolulu', label: 'Honolulu, HI', bounds: { west: -157.9, east: -157.75, south: 21.25, north: 21.4 } } },
    { match: /\bpittsburgh\b|\bbethel park\b|\bmccandless\b/i, def: { market: 'pittsburgh', label: 'Pittsburgh, PA', bounds: { west: -80.05, east: -79.9, south: 40.4, north: 40.5 } } },
    { match: /\bcincinnati\b|\bhamilton, oh\b|\bforest park\b/i, def: { market: 'cincinnati', label: 'Cincinnati, OH', bounds: { west: -84.6, east: -84.45, south: 39.05, north: 39.2 } } },
    { match: /\bboise\b|\bmeridian, id\b|\bnampa\b/i, def: { market: 'boise', label: 'Boise, ID', bounds: { west: -116.3, east: -116.15, south: 43.55, north: 43.7 } } },
    { match: /\bcharleston\b|\bmount pleasant\b|\bnorth charleston\b/i, def: { market: 'charleston', label: 'Charleston, SC', bounds: { west: -79.99, east: -79.85, south: 32.75, north: 32.88 } } },
    { match: /\bdes moines\b|\bwest des moines\b|\bankeny\b/i, def: { market: 'desmoines', label: 'Des Moines, IA', bounds: { west: -93.7, east: -93.55, south: 41.55, north: 41.65 } } },
    { match: /\bsan jose\b|\bsanta clara\b|\bsunnyvale\b|\bcupertino\b/i, def: { market: 'sanjose', label: 'San Jose, CA', bounds: { west: -121.95, east: -121.8, south: 37.28, north: 37.4 } } },
    { match: /\bfort worth\b|\barlington, tx\b/i, def: { market: 'fortworth', label: 'Fort Worth, TX', bounds: { west: -97.4, east: -97.25, south: 32.7, north: 32.85 } } },
    { match: /\bvirginia beach\b|\bchesapeake\b|\bnorfolk\b/i, def: { market: 'virginiabeach', label: 'Virginia Beach, VA', bounds: { west: -76.2, east: -75.98, south: 36.78, north: 36.92 } } },
    { match: /\bcolorado springs\b/i, def: { market: 'coloradosprings', label: 'Colorado Springs, CO', bounds: { west: -104.87, east: -104.72, south: 38.78, north: 38.92 } } },
    { match: /\bgreenville, sc\b|\bgreer\b|\bmauldin\b/i, def: { market: 'greenville', label: 'Greenville, SC', bounds: { west: -82.45, east: -82.3, south: 34.8, north: 34.95 } } },
];

/** Metro labels for every supported market (used in help messages and docs). */
export function supportedMarketLabels(): string[] {
    return METROS.map((row) => row.def.label);
}

/**
 * Resolve a user-supplied location to a supported metro.
 * Returns `null` when the location is not a supported metro.
 */
export function resolveMarket(location: string): MarketDef | null {
    const raw = location.trim();
    if (!raw) return null;
    for (const row of METROS) {
        if (row.match.test(raw)) return row.def;
    }
    return null;
}

/** Four corners (plus closing point) describing a metro window. */
export function windowFromBounds(bounds: MarketBounds): string {
    const points = [
        `${bounds.west} ${bounds.south}`,
        `${bounds.east} ${bounds.south}`,
        `${bounds.east} ${bounds.north}`,
        `${bounds.west} ${bounds.north}`,
        `${bounds.west} ${bounds.south}`,
    ];
    return points.join(',');
}
