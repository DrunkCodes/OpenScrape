/**
 * Static lists and vocabularies: blocklists, junk filters, reject phrases,
 * generic words, industry lexicons. Centralized here so NOTES.md can mirror them.
 */

/** Hosts that can never be a primary website (directories, aggregators, platforms). */
export const BLOCKLISTED_DIRECTORY_DOMAINS = new Set([
  'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com',
  'youtube.com', 'youtu.be', 'tiktok.com', 'yelp.com', 'angi.com',
  'homeadvisor.com', 'houzz.com', 'bbb.org', 'yellowpages.com', 'mapquest.com',
  'tripadvisor.com', 'crunchbase.com', 'bloomberg.com', 'wikipedia.org',
  'indeed.com', 'glassdoor.com', 'duckduckgo.com', 'bing.com', 'google.com',
  'google.ca', 'google.co.uk', 'google.de', 'google.com.au', 'google.nl',
  'google.fr', 'google.com.br', 'google.co.in', 'google.es', 'google.it',
  'google.co.jp', 'google.co.kr', 'google.com.mx', 'google.com.tr',
  'google.pl', 'google.com.ph', 'wix.com', 'squarespace.com', 'godaddy.com',
  'airbnb.com', 'vrbo.com', 'booking.com', 'zillow.com', 'realtor.com',
  'nextdoor.com', 'thumbtack.com', 'angieslist.com', 'merchantcircle.com',
  'mapquest.com', 'yellowbook.com', 'dexknows.com', 'citysearch.com',
  'yell.com', 'cylex.us.com', 'hotfrog.com', 'trustpilot.com',
  'superpages.com', 'whitepages.com', 'linkedin.cn', 't.me',
  'pinterest.com', 'reddit.com', 'craigslist.org', 'ebay.com', 'amazon.com',
  'maps.google.com', 'plus.google.com', 'sites.google.com', 'blogspot.com',
  'wordpress.com', 'tumblr.com', 'medium.com', 'quora.com', 'yelp.ca',
  'psychologytoday.com', 'healthgrades.com', 'zocdoc.com', 'vitals.com',
  'webmd.com', 'doximity.com', 'ratemds.com', 'wellness.com', 'goodtherapy.org',
  'findatopdoc.com', 'npidb.com', 'npino.com', 'healthline.com', 'sharecare.com',
  'md.com', 'usnews.com', 'castleconnolly.com',
]);

/** Reject-page classifiers. Presence of any phrase (case-insensitive) rejects a homepage. */
export const REJECT_PAGE_PHRASES = [
  'domain for sale',
  'buy this domain',
  'this domain is for sale',
  'domain is parked',
  'parked free',
  'sedoparking',
  'godaddy parked',
  'parked domain',
  'buy now and own this domain',
  'this domain may be for sale',
  'the domain is for sale',
  'make an offer on this domain',
  'namepros',
  'afternic',
  'hugedomains',
  'dan.com/buy',
  'sedo.com',
  'learn to code',
  'online course',
  'join now to watch',
  'lyrics',
  'job board',
  'sign up free trial',
  'earn money online',
  'buy a domain',
  'web hosting provider',
];

/** Junk email local parts (spec list + operational junk). */
export const JUNK_EMAIL_LOCAL = new Set([
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'sentry',
  'wixpress', 'example', 'domain', 'email', 'wordpress', 'cloudflare',
  'schema', 'postmaster', 'abuse', 'mailer-daemon', 'nobody',
  'images', 'image', 'img', 'assets', 'webmaster', 'devnull',
]);

/** Disposable / throwaway email domains (small curated list; grows in NOTES.md). */
export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'mailinator.net', 'tempmail.com', 'temp-mail.org',
  'guerrillamail.com', 'guerrillamail.org', '10minutemail.com',
  'yopmail.com', 'throwawaymail.com', 'trashmail.com', 'maildrop.cc',
  'getnada.com', 'dispostable.com', 'mailnesia.com', 'sharklasers.com',
  'mytemp.email', 'tempinbox.com', 'fakeinbox.com', 'spamgourmet.com',
  'mintemail.com', 'mailcatch.com', 'burnermail.io', '33mail.com',
]);

/**
 * Words stripped from brand strings before tokenization: business suffixes,
 * generic company nouns, articles/prepositions. A brand made only of these is weak.
 */
export const GENERIC_BRAND_WORDS = new Set([
  'llc', 'l.l.c', 'inc', 'incorporated', 'incorp', 'ltd', 'limited', 'llp',
  'pllc', 'lp', 'corp', 'corporation', 'co', 'company', 'companies',
  'group', 'holdings', 'holding', 'enterprises', 'enterprise', 'ventures',
  'partners', 'partner', 'associates', 'associate', 'international', 'intl',
  'solutions', 'services', 'service', 'systems', 'system', 'technologies',
  'technology', 'tech', 'industries', 'industry', 'worldwide', 'global',
  'consulting', 'management', 'capital', 'investment', 'investments',
  'the', 'and', 'of', 'for', 'at', 'a', 'an', 'to', 'in', 'on', 'with',
  'bros', 'brothers', 'sons', 'families', 'family', 'est', 'usa', 'us',
  'america', 'american', 'nationwide', 'national',
]);

/**
 * Generic title words that are never brands (Airbnb lesson: "Treehouse" ≠ teamtreehouse).
 */
export const TITLE_GENERIC = new Set([
  'treehouse', 'loft', 'condo', 'condominium', 'villa', 'cabin', 'cottage',
  'house', 'home', 'apartment', 'studio', 'suite', 'retreat', 'hideaway',
  'getaway', 'bungalow', 'farmhouse', 'guesthouse', 'casita', 'yurt',
  'chalet', 'townhouse', 'flat', 'room', 'penthouse', 'duplex', 'trailer',
  'camper', 'camp', 'tent', 'inn', 'motel', 'hotel', 'bed', 'breakfast',
  'place', 'spot', 'space', 'pad', 'stay', 'stays', 'vacation', 'rental',
  'rentals', 'listing', 'superhost', 'host', 'airbnb', 'vrbo', 'property',
  'properties', 'estate', 'estates', 'resort', 'lodge', 'ranch', 'farm',
  'lakehouse', 'beachhouse', 'beach', 'lake', 'mountain', 'view', 'views',
  'luxury', 'cozy', 'modern', 'charming', 'unique', 'private', 'guest',
  'bath', 'bedroom', 'bedrooms', 'baths', 'sleeps', 'acres', 'downtown',
  'midtown', 'uptown', 'east', 'west', 'north', 'south', 'central', 'old',
  'new', 'little', 'big', 'grand', 'hidden', 'secret', 'skyline',
  // Street/context words that describe a listing but are never brands:
  'walk', 'walkable', 'view', 'views', 'drive', 'drives', 'court', 'street',
  'avenue', 'lane', 'road', 'congress', 'capitol', 'historic', 'garden',
  'gardens', 'park', 'square', 'plaza', 'village', 'heights', 'hills',
  'hillside', 'springs', 'creek', 'cove', 'ridge', 'river', 'canyon',
  'sunset', 'sunrise', 'falls', 'meadow', 'grove', 'vineyard', 'oak', 'pine',
  'cedar', 'palm', 'terrace', 'overlook', 'trail', 'summit', 'hollow',
  'valley', 'meadows', 'hill', 'bluff', 'bay', 'harbor', 'shore', 'isle',
  'island', 'peninsula', 'blvd', 'boulevard', 'highway', 'interstate',
  'exit', 'mile', 'block', 'blocks', 'acre', 'sqft', 'squarefootage',
  'king', 'queen', 'bunk', 'twin', 'full', 'murphy', 'sofa', 'bed', 'beds',
  'kitchen', 'kitchenette', 'bathroom', 'bathrooms', 'balcony', 'patio',
  'deck', 'porch', 'yard', 'pool', 'hot', 'tub', 'jacuzzi', 'fireplace',
  'bbq', 'grill', 'amenities', 'amenity', 'pets', 'pet', 'family', 'couples',
  'friends', 'groups', 'business', 'travelers', 'guests', 'guest', 'proximity',
  'minutes', 'steps', 'walking', 'distance', 'near', 'close', 'nearby',
  'convenient', 'quiet', 'peaceful', 'serene', 'stunning', 'gorgeous',
  'beautiful', 'amazing', 'incredible', 'wonderful', 'perfect', 'ideal',
  'spacious', 'open', 'light', 'bright', 'sunny', 'shaded', 'fenced',
]);

/** Platform / channel words removed from queries and title-derived brands. */
export const PLATFORM_WORDS = new Set([
  'airbnb', 'vrbo', 'homeadvisor', 'houzz', 'wellfound', 'facebook',
  'reddit', 'twitter', 'x.com', 'linkedin', 'google', 'maps', 'yelp',
  'zillow', 'booking', 'host', 'hosting', 'superhost', 'listing', 'listings',
  'scraper', 'profile', 'reviews', 'review', 'business', 'page', 'official',
  'website', 'site', 'contact', 'home', 'biz', 'realestate', 'estate',
]);

/**
 * Industry keyword → detection phrases. Used for (a) classifying a brand as
 * a local service business, and (b) "industry language on page" scoring.
 */
export const INDUSTRY_KEYWORDS: Record<string, string[]> = {
  roofing: ['roofing', 'roof repair', 'roofs', 'shingles', 'gutters', 'siding'],
  plumbing: ['plumbing', 'plumber', 'drain', 'sewer', 'water heater', 'leak'],
  hvac: ['hvac', 'heating', 'air conditioning', 'furnace', 'ac repair', 'cooling'],
  electric: ['electrical', 'electrician', 'wiring', 'breaker'],
  law: ['law', 'lawyer', 'attorney', 'legal', 'counsel', 'firm', 'estate planning'],
  dental: ['dental', 'dentist', 'orthodont', 'teeth', 'cosmetic dentistry'],
  realty: ['realty', 'real estate', 'properties', 'brokerage', 'homes for sale', 'realtor'],
  landscaping: ['landscaping', 'landscape', 'lawn', 'lawncare', 'irrigation', 'lawn service'],
  cleaning: ['cleaning', 'maid', 'janitorial', 'carpet cleaning', 'housekeeping'],
  construction: ['construction', 'contractor', 'remodeling', 'renovation', 'builder', 'general contractor'],
  pest: ['pest control', 'exterminat', 'termite', 'rodent'],
  auto: ['auto', 'automotive', 'mechanic', 'tire', 'car repair', 'oil change'],
  beauty: ['salon', 'spa', 'hair', 'nail', 'barber', 'beauty', 'esthetics'],
  moving: ['moving', 'movers', 'relocation'],
  veterinary: ['veterinary', 'vet', 'animal hospital', 'pet care', 'pet grooming'],
  hospitality: ['vacation rental', 'vacation rentals', 'property management', 'lodging', 'short-term rental'],
};

/** True business-entity suffixes (used by query classification for "is this a company?"). */
export const COMPANY_HINT_RE =
  /(?:llc|l\.l\.c\.|inc|incorporated|incorp|ltd|limited|llp|pllc|lp|corp|corporation|co\b|company|group|holdings|enterprises|ventures|partners|associates|solutions|systems|technologies|industries)/i;

/**
 * Service nouns that classify a phrase as a local business even without a
 * company suffix ("Acme Roofing", "Austin Pest Control").
 */
export const SERVICE_NOUN_RE =
  /(?:roofing|plumbing|plumber|hvac|heating|cooling|electric|electrical|electrician|construction|contractor|remodeling|renovation|landscaping|landscape|lawn|cleaning|maid|janitorial|movers?|moving|pest|exterminat|realty|real estate|properties|law|lawyer|attorney|legal|dental|dentist|auto|mechanic|repair|garage|salon|spa|barber|nail|beauty|painting|painters|design|builders?|window|flooring|concrete|fencing|pool|asphalt|foundation|septic|well|tree service|gutters|siding|insulation|drywall|tiling|kitchen|bath|remodel|handyman|landlord|management|property|management)\b/i;

/** Known city-ish token heuristic (prefixes like "East Austin" → city word). */
export const NEIGHBORHOOD_PREFIXES = new Set([
  'east', 'west', 'north', 'south', 'downtown', 'midtown', 'uptown', 'old',
  'new', 'upper', 'lower', 'northeast', 'northwest', 'southeast', 'southwest',
]);

/** US state abbreviations. */
export const STATE_CODES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY','DC','PR','GU','VI','AS','MP',
]);

/** State name → code. */
export const STATE_NAMES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
  colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
  missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH',
  'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
  'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
  'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN',
  texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', 'district of columbia': 'DC',
};

/** Common country codes that also look like TLDs (for label extraction). */
export const KNOWN_TLDS = new Set([
  'com', 'net', 'org', 'io', 'co', 'us', 'uk', 'ca', 'au', 'info', 'biz',
  'me', 'tv', 'cc', 'de', 'fr', 'it', 'nl', 'se', 'no', 'fi', 'dk', 'es',
  'pt', 'pl', 'cz', 'ru', 'in', 'jp', 'cn', 'br', 'mx', 'nz', 'ie', 'ch',
  'at', 'be', 'tr', 'za', 'kr', 'sg', 'my', 'ph', 'th', 'id', 'vn', 'ar',
  'cl', 'co', 'pe', 've', 'ua', 'ro', 'hu', 'gr', 'il', 'ae', 'sa', 'eg',
  'ng', 'ke', 'gh', 'dev', 'app', 'xyz', 'online', 'site', 'store', 'shop',
  'cloud', 'agency', 'law', 'cpa', 'llc', 'ltd', 'tech', 'digital', 'solutions',
  'services', 'fitness', 'studio', 'media', 'network', 'systems', 'design',
  'pro', 'work', 'live', 'news', 'blog', 'club', 'guru', 'global',
]);

/** Suffix vocabulary: brand token + suffix = acceptable domain ("acmeliving.com"). */
export const BRAND_SUFFIXES = new Set([
  'living', 'stays', 'stay', 'rental', 'rentals', 'vacation', 'property',
  'properties', 'homes', 'home', 'realty', 'realestate', 'estate', 'llc',
  'inc', 'co', 'company', 'group', 'services', 'service', 'solutions',
  'roofing', 'plumbing', 'hvac', 'electric', 'electrical', 'heating',
  'cooling', 'air', 'cleaning', 'lawn', 'landscape', 'landscaping',
  'construction', 'remodeling', 'restoration', 'painting', 'contractors',
  'contractor', 'builders', 'builder', 'law', 'legal', 'dental', 'dentist',
  'auto', 'mechanic', 'repair', 'garage', 'moving', 'movers', 'pest',
  'design', 'studio', 'salon', 'spa', 'vet', 'medical', 'care', 'health',
]);

/**
 * Probability-style helpers for weak seeds. Tokens of length ≤ 3 that appear
 * as mere substrings inside a longer domain label are rejected (kasa ⊂ kasasa).
 */
export const SHORT_TOKEN_LENGTH = 4;

/** TLDs we are willing to consider for domain guesses. */
export const GUESS_TLDS = ['com', 'net', 'org', 'co'];

/**
 * Common English words that appear in brand names but are NOT distinctive
 * ("Honest", "United", "Best"). A single-token brand from this list requires
 * industry/geo co-evidence on the page before it can be accepted — the
 * united.com-airline lesson.
 */
export const COMMON_BRAND_WORDS = new Set([
  'honest', 'united', 'american', 'national', 'best', 'elite', 'premier',
  'pro', 'ace', 'summit', 'crown', 'gold', 'golden', 'diamond', 'star',
  'city', 'state', 'first', 'top', 'classic', 'royal', 'capital', 'central',
  'metro', 'global', 'local', 'family', 'friendly', 'prime', 'pure', 'true',
  'bright', 'clear', 'clean', 'green', 'blue', 'red', 'white', 'black',
  'silver', 'super', 'great', 'good', 'new', 'old', 'north', 'south', 'east',
  'west', 'northern', 'southern', 'eastern', 'western', 'general', 'modern',
  'advance', 'advanced', 'total', 'complete', 'quality', 'value', 'choice',
  'master', 'main', 'big', 'small', 'grand', 'fine', 'fair', 'fresh', 'sunny',
]);
