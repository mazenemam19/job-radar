import { COUNTRY_FLAGS, countryFlagFromCode } from "./constants";
import type { JobEmploymentType } from "./types";

export type WorkplaceType = "on_site" | "hybrid" | "remote" | "unknown";

export interface NormalizedPostingLocation {
  sourceLocation: string;
  city: string | null;
  country: string;
  countryCode: string | null;
  countryFlag: string;
}

/**
 * Location-text country aliases → ISO 3166-1 alpha-2. Full ISO coverage plus
 * common endonyms/exonyms; matchCountry() tests longest aliases first, so
 * contained names ("north korea" inside "korea", "papua new guinea" inside
 * "guinea") resolve to the more specific country. Two-letter codes are NOT
 * listed here: bare tokens go through the codeMatch branch instead.
 */
const COUNTRY_CODES: Record<string, string> = {
  afghanistan: "AF",
  albania: "AL",
  algeria: "DZ",
  andorra: "AD",
  angola: "AO",
  "antigua and barbados": "AG",
  "antigua, barbuda and barbuda": "AG",
  argentina: "AR",
  armenia: "AM",
  australia: "AU",
  austria: "AT",
  azerbaijan: "AZ",
  bahamas: "BS",
  bahrain: "BH",
  bangladesh: "BD",
  barbados: "BB",
  belarus: "BY",
  belgium: "BE",
  belize: "BZ",
  benin: "BJ",
  bhutan: "BT",
  bolivia: "BO",
  "bosnia and herzegovina": "BA",
  bosnia: "BA",
  hercegovina: "BA",
  botswana: "BW",
  brazil: "BR",
  brunei: "BN",
  bulgaria: "BG",
  "burkina faso": "BF",
  burundi: "BI",
  "cape verde": "CV",
  "cabo verde": "CV",
  cambodia: "KH",
  cameroon: "CM",
  canada: "CA",
  "central african republic": "CF",
  chad: "TD",
  chile: "CL",
  china: "CN",
  colombia: "CO",
  comoros: "KM",
  congo: "CG",
  "congo - brazzaville": "CG",
  "congo republic": "CG",
  "republic of the congo": "CG",
  "democratic republic of the congo": "CD",
  "democratic republic of congo": "CD",
  "dr congo": "CD",
  "dr congo - kinshasa": "CD",
  "costa rica": "CR",
  "côte d'ivoire": "CI",
  "cote d'ivoire": "CI",
  "ivory coast": "CI",
  croatia: "HR",
  cuba: "CU",
  cyprus: "CY",
  czechia: "CZ",
  "czech republic": "CZ",
  denmark: "DK",
  djibouti: "DJ",
  dominica: "DM",
  "dominican republic": "DO",
  ecuador: "EC",
  egypt: "EG",
  "el salvador": "SV",
  "equatorial guinea": "GQ",
  eritrea: "ER",
  estonia: "EE",
  eswatini: "SZ",
  swaziland: "SZ",
  ethiopia: "ET",
  fiji: "FJ",
  finland: "FI",
  france: "FR",
  gabon: "GA",
  gambia: "GM",
  // "georgia" is deliberately absent: the US-state name collides with the
  // country, and country-Georgia postings resolve through the Tbilisi city.
  germany: "DE",
  deutschland: "DE",
  ghana: "GH",
  gibraltar: "GI",
  greece: "GR",
  grenada: "GD",
  guatemala: "GT",
  guinea: "GN",
  "guinea-bissau": "GW",
  guyana: "GY",
  haiti: "HT",
  "holy see": "VA",
  vatican: "VA",
  honduras: "HN",
  hungary: "HU",
  iceland: "IS",
  india: "IN",
  indonesia: "ID",
  iran: "IR",
  iraq: "IQ",
  ireland: "IE",
  israel: "IL",
  italy: "IT",
  jamaica: "JM",
  japan: "JP",
  jordan: "JO",
  kazakhstan: "KZ",
  kenya: "KE",
  kiribati: "KI",
  "south korea": "KR",
  korea: "KR",
  "north korea": "KP",
  kuwait: "KW",
  kyrgyzstan: "KG",
  laos: "LA",
  latvia: "LV",
  lebanon: "LB",
  lesotho: "LS",
  liberia: "LR",
  libya: "LY",
  liechtenstein: "LI",
  lithuania: "LT",
  luxembourg: "LU",
  madagascar: "MG",
  malawi: "MW",
  malaysia: "MY",
  maldives: "MV",
  mali: "ML",
  malta: "MT",
  "marshall islands": "MH",
  mauritania: "MR",
  mauritius: "MU",
  mexico: "MX",
  micronesia: "FM",
  moldova: "MD",
  monaco: "MC",
  mongolia: "MN",
  montenegro: "ME",
  morocco: "MA",
  mozambique: "MZ",
  myanmar: "MM",
  burma: "MM",
  namibia: "NA",
  nauru: "NR",
  nepal: "NP",
  netherlands: "NL",
  "new zealand": "NZ",
  nicaragua: "NI",
  niger: "NE",
  nigeria: "NG",
  macedonia: "MK",
  "north macedonia": "MK",
  norway: "NO",
  oman: "OM",
  pakistan: "PK",
  palau: "PW",
  palestine: "PS",
  panama: "PA",
  "papua new guinea": "PG",
  paraguay: "PY",
  peru: "PE",
  philippines: "PH",
  poland: "PL",
  portugal: "PT",
  "puerto rico": "PR",
  qatar: "QA",
  romania: "RO",
  russia: "RU",
  "russian federation": "RU",
  rwanda: "RW",
  "saint kitts and nevis": "KN",
  "saint lucia": "LC",
  "saint vincent and the grenadines": "VC",
  samoa: "WS",
  "sao tome and principe": "ST",
  "são tomé and príncipe": "ST",
  "saudi arabia": "SA",
  senegal: "SN",
  serbia: "RS",
  seychelles: "SC",
  "sierra leone": "SL",
  singapore: "SG",
  slovakia: "SK",
  slovenia: "SI",
  "solomon islands": "SB",
  somalia: "SO",
  "south africa": "ZA",
  "south sudan": "SS",
  spain: "ES",
  "sri lanka": "LK",
  sudan: "SD",
  suriname: "SR",
  sweden: "SE",
  switzerland: "CH",
  syria: "SY",
  tajikistan: "TJ",
  tanzania: "TZ",
  thailand: "TH",
  "timor-leste": "TL",
  "east timor": "TL",
  togo: "TG",
  tonga: "TO",
  "trinidad and tobago": "TT",
  tunisia: "TN",
  turkey: "TR",
  türkiye: "TR",
  turkmenistan: "TM",
  tuvalu: "TV",
  uganda: "UG",
  ukraine: "UA",
  "united arab emirates": "AE",
  uae: "AE",
  "united kingdom": "GB",
  uk: "GB",
  "great britain": "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  "united states": "US",
  "united states of america": "US",
  usa: "US",
  uruguay: "UY",
  uzbekistan: "UZ",
  vanuatu: "VU",
  venezuela: "VE",
  vietnam: "VN",
  "viet nam": "VN",
  yemen: "YE",
  zambia: "ZM",
  zimbabwe: "ZW",
};

/** Display name per ISO 3166-1 alpha-2 code. Covers every code the
 *  alias/city maps can resolve, so matchCountry() and the flag derivation
 *  never fall back to the raw location text. */
const COUNTRY_NAMES: Record<string, string> = {
  AF: "Afghanistan",
  AL: "Albania",
  DZ: "Algeria",
  AD: "Andorra",
  AO: "Angola",
  AG: "Antigua and Barbuda",
  AR: "Argentina",
  AM: "Armenia",
  AU: "Australia",
  AT: "Austria",
  AZ: "Azerbaijan",
  BS: "Bahamas",
  BH: "Bahrain",
  BD: "Bangladesh",
  BB: "Barbados",
  BY: "Belarus",
  BE: "Belgium",
  BZ: "Belize",
  BJ: "Benin",
  BT: "Bhutan",
  BO: "Bolivia",
  BA: "Bosnia and Herzegovina",
  BW: "Botswana",
  BR: "Brazil",
  BN: "Brunei",
  BG: "Bulgaria",
  BF: "Burkina Faso",
  BI: "Burundi",
  CV: "Cape Verde",
  KH: "Cambodia",
  CM: "Cameroon",
  CA: "Canada",
  CF: "Central African Republic",
  TD: "Chad",
  CL: "Chile",
  CN: "China",
  CO: "Colombia",
  KM: "Comoros",
  CG: "Republic of the Congo",
  CD: "DR Congo",
  CR: "Costa Rica",
  CI: "Côte d'Ivoire",
  HR: "Croatia",
  CU: "Cuba",
  CY: "Cyprus",
  CZ: "Czechia",
  DK: "Denmark",
  DJ: "Djibouti",
  DM: "Dominica",
  DO: "Dominican Republic",
  EC: "Ecuador",
  EG: "Egypt",
  SV: "El Salvador",
  GQ: "Equatorial Guinea",
  ER: "Eritrea",
  EE: "Estonia",
  SZ: "Eswatini",
  ET: "Ethiopia",
  FJ: "Fiji",
  FI: "Finland",
  FR: "France",
  GA: "Gabon",
  GM: "Gambia",
  GE: "Georgia",
  DE: "Germany",
  GH: "Ghana",
  GI: "Gibraltar",
  GR: "Greece",
  GD: "Grenada",
  GT: "Guatemala",
  GN: "Guinea",
  GW: "Guinea-Bissau",
  GY: "Guyana",
  HT: "Haiti",
  VA: "Vatican City",
  HN: "Honduras",
  HU: "Hungary",
  IS: "Iceland",
  IN: "India",
  ID: "Indonesia",
  IR: "Iran",
  IQ: "Iraq",
  IE: "Ireland",
  IL: "Israel",
  IT: "Italy",
  JM: "Jamaica",
  JP: "Japan",
  JO: "Jordan",
  KZ: "Kazakhstan",
  KE: "Kenya",
  KI: "Kiribati",
  KR: "South Korea",
  KP: "North Korea",
  KW: "Kuwait",
  KG: "Kyrgyzstan",
  LA: "Laos",
  LV: "Latvia",
  LB: "Lebanon",
  LS: "Lesotho",
  LR: "Liberia",
  LY: "Libya",
  LI: "Liechtenstein",
  LT: "Lithuania",
  LU: "Luxembourg",
  MG: "Madagascar",
  MW: "Malawi",
  MY: "Malaysia",
  MV: "Maldives",
  ML: "Mali",
  MT: "Malta",
  MH: "Marshall Islands",
  MR: "Mauritania",
  MU: "Mauritius",
  MX: "Mexico",
  FM: "Micronesia",
  MD: "Moldova",
  MC: "Monaco",
  MN: "Mongolia",
  ME: "Montenegro",
  MA: "Morocco",
  MZ: "Mozambique",
  MM: "Myanmar",
  NA: "Namibia",
  NR: "Nauru",
  NP: "Nepal",
  NL: "Netherlands",
  NZ: "New Zealand",
  NI: "Nicaragua",
  NE: "Niger",
  NG: "Nigeria",
  MK: "North Macedonia",
  GB: "UK",
  NO: "Norway",
  OM: "Oman",
  PK: "Pakistan",
  PW: "Palau",
  PS: "Palestine",
  PA: "Panama",
  PG: "Papua New Guinea",
  PY: "Paraguay",
  PE: "Peru",
  PH: "Philippines",
  PL: "Poland",
  PT: "Portugal",
  PR: "Puerto Rico",
  QA: "Qatar",
  RO: "Romania",
  RU: "Russia",
  RW: "Rwanda",
  KN: "Saint Kitts and Nevis",
  LC: "Saint Lucia",
  VC: "Saint Vincent and the Grenadines",
  WS: "Samoa",
  ST: "São Tomé and Príncipe",
  SA: "Saudi Arabia",
  SN: "Senegal",
  RS: "Serbia",
  SC: "Seychelles",
  SL: "Sierra Leone",
  SG: "Singapore",
  SK: "Slovakia",
  SI: "Slovenia",
  SB: "Solomon Islands",
  SO: "Somalia",
  ZA: "South Africa",
  SS: "South Sudan",
  ES: "Spain",
  LK: "Sri Lanka",
  SD: "Sudan",
  SR: "Suriname",
  SE: "Sweden",
  CH: "Switzerland",
  SY: "Syria",
  TJ: "Tajikistan",
  TZ: "Tanzania",
  TH: "Thailand",
  TL: "Timor-Leste",
  TG: "Togo",
  TO: "Tonga",
  TT: "Trinidad and Tobago",
  TN: "Tunisia",
  TR: "Turkey",
  TM: "Turkmenistan",
  TV: "Tuvalu",
  UG: "Uganda",
  UA: "Ukraine",
  AE: "UAE",
  US: "USA",
  UY: "Uruguay",
  UZ: "Uzbekistan",
  VU: "Vanuatu",
  VE: "Venezuela",
  VN: "Vietnam",
  YE: "Yemen",
  ZM: "Zambia",
  ZW: "Zimbabwe",
};

const LOCATION_COUNTRY_ALIASES: Record<string, { country: string; code: string }> = {
  california: { country: "USA", code: "US" },
};

interface CityCountry {
  city: string;
  country: string;
  code: string;
}

const CITY_COUNTRIES: Record<string, CityCountry> = {
  berlin: { city: "Berlin", country: "Germany", code: "DE" },
  bremen: { city: "Bremen", country: "Germany", code: "DE" },
  hamburg: { city: "Hamburg", country: "Germany", code: "DE" },
  munich: { city: "Munich", country: "Germany", code: "DE" },
  münchen: { city: "München", country: "Germany", code: "DE" },
  nuremberg: { city: "Nuremberg", country: "Germany", code: "DE" },
  nürnberg: { city: "Nürnberg", country: "Germany", code: "DE" },
  erlangen: { city: "Erlangen", country: "Germany", code: "DE" },
  buckenhof: { city: "Buckenhof", country: "Germany", code: "DE" },
  frankfurt: { city: "Frankfurt", country: "Germany", code: "DE" },
  stuttgart: { city: "Stuttgart", country: "Germany", code: "DE" },
  cologne: { city: "Cologne", country: "Germany", code: "DE" },
  köln: { city: "Köln", country: "Germany", code: "DE" },
  cairo: { city: "Cairo", country: "Egypt", code: "EG" },
  giza: { city: "Giza", country: "Egypt", code: "EG" },
  alexandria: { city: "Alexandria", country: "Egypt", code: "EG" },
  london: { city: "London", country: "UK", code: "GB" },
  dublin: { city: "Dublin", country: "Ireland", code: "IE" },
  amsterdam: { city: "Amsterdam", country: "Netherlands", code: "NL" },
  paris: { city: "Paris", country: "France", code: "FR" },
  madrid: { city: "Madrid", country: "Spain", code: "ES" },
  barcelona: { city: "Barcelona", country: "Spain", code: "ES" },
  lisbon: { city: "Lisbon", country: "Portugal", code: "PT" },
  vienna: { city: "Vienna", country: "Austria", code: "AT" },
  zurich: { city: "Zurich", country: "Switzerland", code: "CH" },
  stockholm: { city: "Stockholm", country: "Sweden", code: "SE" },
  copenhagen: { city: "Copenhagen", country: "Denmark", code: "DK" },
  sofia: { city: "Sofia", country: "Bulgaria", code: "BG" },
  warsaw: { city: "Warsaw", country: "Poland", code: "PL" },
  prague: { city: "Prague", country: "Czechia", code: "CZ" },
  rome: { city: "Rome", country: "Italy", code: "IT" },
  tokyo: { city: "Tokyo", country: "Japan", code: "JP" },
  osaka: { city: "Osaka", country: "Japan", code: "JP" },
  kyoto: { city: "Kyoto", country: "Japan", code: "JP" },
  johannesburg: { city: "Johannesburg", country: "South Africa", code: "ZA" },
  "cape town": { city: "Cape Town", country: "South Africa", code: "ZA" },
  "mexico city": { city: "Mexico City", country: "Mexico", code: "MX" },
  "buenos aires": { city: "Buenos Aires", country: "Argentina", code: "AR" },
  "são paulo": { city: "São Paulo", country: "Brazil", code: "BR" },
  "sao paulo": { city: "Sao Paulo", country: "Brazil", code: "BR" },
  "rio de janeiro": { city: "Rio de Janeiro", country: "Brazil", code: "BR" },
  mumbai: { city: "Mumbai", country: "India", code: "IN" },
  delhi: { city: "Delhi", country: "India", code: "IN" },
  bengaluru: { city: "Bengaluru", country: "India", code: "IN" },
  bangalore: { city: "Bangalore", country: "India", code: "IN" },
  jakarta: { city: "Jakarta", country: "Indonesia", code: "ID" },
  "san francisco": { city: "San Francisco", country: "USA", code: "US" },
  "new york": { city: "New York", country: "USA", code: "US" },
  chicago: { city: "Chicago", country: "USA", code: "US" },
  seattle: { city: "Seattle", country: "USA", code: "US" },
  austin: { city: "Austin", country: "USA", code: "US" },
  boston: { city: "Boston", country: "USA", code: "US" },
  manila: { city: "Manila", country: "Philippines", code: "PH" },
  // --- expanded coverage (issue #130): feed-driven cities first ---
  tampere: { city: "Tampere", country: "Finland", code: "FI" },
  jeddah: { city: "Jeddah", country: "Saudi Arabia", code: "SA" },
  nyc: { city: "New York", country: "USA", code: "US" },
  // --- Europe ---
  dusseldorf: { city: "Düsseldorf", country: "Germany", code: "DE" },
  düsseldorf: { city: "Düsseldorf", country: "Germany", code: "DE" },
  leipzig: { city: "Leipzig", country: "Germany", code: "DE" },
  dresden: { city: "Dresden", country: "Germany", code: "DE" },
  hannover: { city: "Hannover", country: "Germany", code: "DE" },
  dortmund: { city: "Dortmund", country: "Germany", code: "DE" },
  oslo: { city: "Oslo", country: "Norway", code: "NO" },
  helsinki: { city: "Helsinki", country: "Finland", code: "FI" },
  reykjavik: { city: "Reykjavik", country: "Iceland", code: "IS" },
  manchester: { city: "Manchester", country: "UK", code: "GB" },
  edinburgh: { city: "Edinburgh", country: "UK", code: "GB" },
  glasgow: { city: "Glasgow", country: "UK", code: "GB" },
  leeds: { city: "Leeds", country: "UK", code: "GB" },
  bristol: { city: "Bristol", country: "UK", code: "GB" },
  lyon: { city: "Lyon", country: "France", code: "FR" },
  marseille: { city: "Marseille", country: "France", code: "FR" },
  valencia: { city: "Valencia", country: "Spain", code: "ES" },
  porto: { city: "Porto", country: "Portugal", code: "PT" },
  milan: { city: "Milan", country: "Italy", code: "IT" },
  turin: { city: "Turin", country: "Italy", code: "IT" },
  venice: { city: "Venice", country: "Italy", code: "IT" },
  florence: { city: "Florence", country: "Italy", code: "IT" },
  brussels: { city: "Brussels", country: "Belgium", code: "BE" },
  luxembourg: { city: "Luxembourg", country: "Luxembourg", code: "LU" },
  budapest: { city: "Budapest", country: "Hungary", code: "HU" },
  bucharest: { city: "Bucharest", country: "Romania", code: "RO" },
  zagreb: { city: "Zagreb", country: "Croatia", code: "HR" },
  belgrade: { city: "Belgrade", country: "Serbia", code: "RS" },
  bratislava: { city: "Bratislava", country: "Slovakia", code: "SK" },
  ljubljana: { city: "Ljubljana", country: "Slovenia", code: "SI" },
  sarajevo: { city: "Sarajevo", country: "Bosnia and Herzegovina", code: "BA" },
  skopje: { city: "Skopje", country: "North Macedonia", code: "MK" },
  tirana: { city: "Tirana", country: "Albania", code: "AL" },
  vilnius: { city: "Vilnius", country: "Lithuania", code: "LT" },
  riga: { city: "Riga", country: "Latvia", code: "LV" },
  tallinn: { city: "Tallinn", country: "Estonia", code: "EE" },
  kyiv: { city: "Kyiv", country: "Ukraine", code: "UA" },
  kiev: { city: "Kyiv", country: "Ukraine", code: "UA" },
  moscow: { city: "Moscow", country: "Russia", code: "RU" },
  athens: { city: "Athens", country: "Greece", code: "GR" },
  valletta: { city: "Valletta", country: "Malta", code: "MT" },
  chisinau: { city: "Chisinau", country: "Moldova", code: "MD" },
  minsk: { city: "Minsk", country: "Belarus", code: "BY" },
  krakow: { city: "Krakow", country: "Poland", code: "PL" },
  istanbul: { city: "Istanbul", country: "Turkey", code: "TR" },
  ankara: { city: "Ankara", country: "Turkey", code: "TR" },
  // --- Americas ---
  "los angeles": { city: "Los Angeles", country: "USA", code: "US" },
  miami: { city: "Miami", country: "USA", code: "US" },
  washington: { city: "Washington", country: "USA", code: "US" },
  "washington dc": { city: "Washington", country: "USA", code: "US" },
  "san diego": { city: "San Diego", country: "USA", code: "US" },
  dallas: { city: "Dallas", country: "USA", code: "US" },
  houston: { city: "Houston", country: "USA", code: "US" },
  philadelphia: { city: "Philadelphia", country: "USA", code: "US" },
  atlanta: { city: "Atlanta", country: "USA", code: "US" },
  denver: { city: "Denver", country: "USA", code: "US" },
  portland: { city: "Portland", country: "USA", code: "US" },
  montreal: { city: "Montreal", country: "Canada", code: "CA" },
  vancouver: { city: "Vancouver", country: "Canada", code: "CA" },
  ottawa: { city: "Ottawa", country: "Canada", code: "CA" },
  monterrey: { city: "Monterrey", country: "Mexico", code: "MX" },
  bogota: { city: "Bogotá", country: "Colombia", code: "CO" },
  medellin: { city: "Medellín", country: "Colombia", code: "CO" },
  cali: { city: "Cali", country: "Colombia", code: "CO" },
  lima: { city: "Lima", country: "Peru", code: "PE" },
  santiago: { city: "Santiago", country: "Chile", code: "CL" },
  caracas: { city: "Caracas", country: "Venezuela", code: "VE" },
  quito: { city: "Quito", country: "Ecuador", code: "EC" },
  montevideo: { city: "Montevideo", country: "Uruguay", code: "UY" },
  "panama city": { city: "Panama City", country: "Panama", code: "PA" },
  "guatemala city": { city: "Guatemala City", country: "Guatemala", code: "GT" },
  havana: { city: "Havana", country: "Cuba", code: "CU" },
  "san juan": { city: "San Juan", country: "Puerto Rico", code: "PR" },
  // --- Africa ---
  casablanca: { city: "Casablanca", country: "Morocco", code: "MA" },
  rabat: { city: "Rabat", country: "Morocco", code: "MA" },
  algiers: { city: "Algiers", country: "Algeria", code: "DZ" },
  tunis: { city: "Tunis", country: "Tunisia", code: "TN" },
  accra: { city: "Accra", country: "Ghana", code: "GH" },
  lagos: { city: "Lagos", country: "Nigeria", code: "NG" },
  abuja: { city: "Abuja", country: "Nigeria", code: "NG" },
  nairobi: { city: "Nairobi", country: "Kenya", code: "KE" },
  kampala: { city: "Kampala", country: "Uganda", code: "UG" },
  kigali: { city: "Kigali", country: "Rwanda", code: "RW" },
  "addis ababa": { city: "Addis Ababa", country: "Ethiopia", code: "ET" },
  // --- Middle East ---
  dubai: { city: "Dubai", country: "UAE", code: "AE" },
  "abu dhabi": { city: "Abu Dhabi", country: "UAE", code: "AE" },
  riyadh: { city: "Riyadh", country: "Saudi Arabia", code: "SA" },
  mekkah: { city: "Mecca", country: "Saudi Arabia", code: "SA" },
  makkah: { city: "Mecca", country: "Saudi Arabia", code: "SA" },
  medina: { city: "Medina", country: "Saudi Arabia", code: "SA" },
  doha: { city: "Doha", country: "Qatar", code: "QA" },
  "kuwait city": { city: "Kuwait City", country: "Kuwait", code: "KW" },
  manama: { city: "Manama", country: "Bahrain", code: "BH" },
  muscat: { city: "Muscat", country: "Oman", code: "OM" },
  amman: { city: "Amman", country: "Jordan", code: "JO" },
  beirut: { city: "Beirut", country: "Lebanon", code: "LB" },
  "tel aviv": { city: "Tel Aviv", country: "Israel", code: "IL" },
  jerusalem: { city: "Jerusalem", country: "Israel", code: "IL" },
  haifa: { city: "Haifa", country: "Israel", code: "IL" },
  tehran: { city: "Tehran", country: "Iran", code: "IR" },
  baghdad: { city: "Baghdad", country: "Iraq", code: "IQ" },
  // --- Asia-Pacific ---
  chennai: { city: "Chennai", country: "India", code: "IN" },
  hyderabad: { city: "Hyderabad", country: "India", code: "IN" },
  pune: { city: "Pune", country: "India", code: "IN" },
  kolkata: { city: "Kolkata", country: "India", code: "IN" },
  karachi: { city: "Karachi", country: "Pakistan", code: "PK" },
  lahore: { city: "Lahore", country: "Pakistan", code: "PK" },
  islamabad: { city: "Islamabad", country: "Pakistan", code: "PK" },
  dhaka: { city: "Dhaka", country: "Bangladesh", code: "BD" },
  colombo: { city: "Colombo", country: "Sri Lanka", code: "LK" },
  kathmandu: { city: "Kathmandu", country: "Nepal", code: "NP" },
  bangkok: { city: "Bangkok", country: "Thailand", code: "TH" },
  "chiang mai": { city: "Chiang Mai", country: "Thailand", code: "TH" },
  "ho chi minh city": { city: "Ho Chi Minh City", country: "Vietnam", code: "VN" },
  hanoi: { city: "Hanoi", country: "Vietnam", code: "VN" },
  "kuala lumpur": { city: "Kuala Lumpur", country: "Malaysia", code: "MY" },
  cebu: { city: "Cebu City", country: "Philippines", code: "PH" },
  beijing: { city: "Beijing", country: "China", code: "CN" },
  shanghai: { city: "Shanghai", country: "China", code: "CN" },
  guangzhou: { city: "Guangzhou", country: "China", code: "CN" },
  shenzhen: { city: "Shenzhen", country: "China", code: "CN" },
  hangzhou: { city: "Hangzhou", country: "China", code: "CN" },
  seoul: { city: "Seoul", country: "South Korea", code: "KR" },
  busan: { city: "Busan", country: "South Korea", code: "KR" },
  yokohama: { city: "Yokohama", country: "Japan", code: "JP" },
  nagoya: { city: "Nagoya", country: "Japan", code: "JP" },
  almaty: { city: "Almaty", country: "Kazakhstan", code: "KZ" },
  astana: { city: "Astana", country: "Kazakhstan", code: "KZ" },
  tashkent: { city: "Tashkent", country: "Uzbekistan", code: "UZ" },
  tbilisi: { city: "Tbilisi", country: "Georgia", code: "GE" },
  baku: { city: "Baku", country: "Azerbaijan", code: "AZ" },
  yerevan: { city: "Yerevan", country: "Armenia", code: "AM" },
  melbourne: { city: "Melbourne", country: "Australia", code: "AU" },
  brisbane: { city: "Brisbane", country: "Australia", code: "AU" },
  auckland: { city: "Auckland", country: "New Zealand", code: "NZ" },
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * US state abbreviations that collide with ISO country codes. A bare
 * two-letter token like the one in "Atlanta, GA" or "Savannah, GA" must not
 * resolve to Gabon, Canada, India, …, so bare tokens are only treated as
 * country codes when they are not ambiguous with a US state. Unresolved
 * locations stay visible for review instead of being guessed.
 */
const AMBIGUOUS_BARE_COUNTRY_CODES = new Set([
  "AL",
  "AR",
  "CA",
  "CO",
  "DE",
  "GA",
  "ID",
  "IN",
  "LA",
  "MD",
  "ME",
  "NE",
  "PA",
  "SC",
  "SD",
  "VA",
]);

function matchCountry(location: string): { country: string; code: string } | null {
  const lower = location.toLowerCase();
  const entries = Object.entries(COUNTRY_CODES).sort(([a], [b]) => b.length - a.length);
  for (const [alias, info] of entries) {
    if (new RegExp(`\\b${escapeRegex(alias)}\\b`, "i").test(lower)) {
      return { country: COUNTRY_NAMES[info] ?? alias, code: info };
    }
  }
  const codeMatch = location.match(/(?:^|[,\s])([A-Z]{2})(?:$|[,\s])/);
  const bareCode = codeMatch?.[1] === "UK" ? "GB" : codeMatch?.[1];
  if (bareCode && COUNTRY_NAMES[bareCode] && !AMBIGUOUS_BARE_COUNTRY_CODES.has(bareCode)) {
    return { country: COUNTRY_NAMES[bareCode], code: bareCode };
  }
  return null;
}

function cleanCityCandidate(value: string): string | null {
  const candidate = value
    .replace(/\b(remote|hybrid|on[ -]?site|work from home)\b/gi, " ")
    .replace(/\b(office|headquarters|hq)\b/gi, " ")
    .replace(/[()]/g, " ")
    .trim()
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .replace(/\s+/g, " ");
  if (!candidate || /^(worldwide|global|multiple locations|anywhere|unknown)$/i.test(candidate)) {
    return null;
  }
  return candidate;
}

function matchKnownCity(location: string): CityCountry | null {
  const entries = Object.entries(CITY_COUNTRIES).sort(([a], [b]) => b.length - a.length);
  for (const [name, city] of entries) {
    if (new RegExp(`(?:^|[^\\p{L}])${escapeRegex(name)}(?=$|[^\\p{L}])`, "iu").test(location)) {
      return city;
    }
  }
  return null;
}

function matchLocationCountry(location: string): { country: string; code: string } | null {
  for (const [alias, resolved] of Object.entries(LOCATION_COUNTRY_ALIASES)) {
    if (new RegExp(`(?:^|[^\\p{L}])${escapeRegex(alias)}(?=$|[^\\p{L}])`, "iu").test(location)) {
      return resolved;
    }
  }
  return null;
}

function isRegionalOrUnspecifiedLocation(location: string): boolean {
  return (
    !location ||
    /\b(global|emea|worldwide|any office|multiple locations|remote|anywhere)\b/i.test(location)
  );
}

export function normalizePostingLocation(
  rawLocation: string,
  title = "",
): NormalizedPostingLocation {
  const sourceLocation = rawLocation.trim();
  const sourceCountry = matchCountry(sourceLocation);
  const firstPart = sourceLocation.split(/[;,|]/, 1)[0] ?? "";
  const cityCandidate = cleanCityCandidate(firstPart);
  const cityCountry = matchKnownCity(sourceLocation);
  const city =
    cityCountry?.city ??
    (cityCandidate && !matchCountry(cityCandidate) && !matchLocationCountry(cityCandidate)
      ? cityCandidate
      : null);
  const sourceResolved =
    sourceCountry ?? cityCountry ?? matchLocationCountry(sourceLocation) ?? null;
  const titleCountry =
    !sourceResolved && isRegionalOrUnspecifiedLocation(sourceLocation) ? matchCountry(title) : null;
  const resolved = sourceResolved ?? titleCountry;

  return {
    sourceLocation,
    city,
    country: resolved?.country ?? "Unknown",
    countryCode: resolved?.code ?? null,
    countryFlag: resolved
      ? (COUNTRY_FLAGS[resolved.code] ?? countryFlagFromCode(resolved.code) ?? "🌍")
      : "🌍",
  };
}

export function inferWorkplaceType(
  rawLocation: string,
  title: string,
  description: string,
  atsValue?: string,
): WorkplaceType {
  const metadata = (atsValue ?? "").toLowerCase().replace(/[ -]/g, "_");
  if (/^(remote|fully_remote|distributed)$/.test(metadata)) return "remote";
  if (/^(hybrid|flexible)$/.test(metadata)) return "hybrid";
  if (/^(on_site|onsite|office)$/.test(metadata)) return "on_site";

  if (/\bremote\b/i.test(rawLocation)) return "remote";

  const locationAndTitle = `${rawLocation} ${title}`;
  if (
    /\b(fully remote|remote-first|remote position|remote role|work from home|home-based)\b/i.test(
      locationAndTitle,
    )
  ) {
    return "remote";
  }
  if (/\bhybrid\b/i.test(locationAndTitle) || /\bhybrid work(?:ing)? model\b/i.test(description)) {
    return "hybrid";
  }
  if (/\b(on[ -]?site|in-office|office-based|office based)\b/i.test(locationAndTitle)) {
    return "on_site";
  }
  return "unknown";
}

const EMPLOYMENT_PATTERNS: Array<[JobEmploymentType, RegExp]> = [
  ["working_student", /\b(werkstudent(?:in)?|working student|student employee)\b/i],
  ["part_time", /\b(part[ -]?time|teilzeit)\b/i],
  ["full_time", /\b(full[ -]?time|vollzeit)\b/i],
  ["internship", /\b(internship|intern|praktikum|praktikant(?:in)?)\b/i],
  ["mini_job", /\b(mini[ -]?job|minijob)\b/i],
  ["apprenticeship", /\b(apprentice(?:ship)?|ausbildung|trainee program)\b/i],
  ["contract", /\b(contractor?|fixed[ -]term contract)\b/i],
  ["temporary", /\b(temporary|befristet)\b/i],
  ["freelance", /\b(freelance|freiberuflich)\b/i],
];

export function inferEmploymentTypes(...values: Array<string | undefined>): JobEmploymentType[] {
  const text = values.filter(Boolean).join(" ");
  return EMPLOYMENT_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(([type]) => type);
}

const LANGUAGE_NAMES: Array<[string, RegExp]> = [
  ["German", /\b(german|deutsch(?:e|er|es|en)?)\b/i],
  ["English", /\b(english|englisch)\b/i],
  ["Arabic", /\b(arabic|arabisch)\b/i],
  ["French", /\b(french|französisch|francais|français)\b/i],
  ["Spanish", /\b(spanish|español|espanol|spanisch)\b/i],
  ["Dutch", /\b(dutch|niederländisch|nederlands)\b/i],
];

export interface LanguageClues {
  requirements: string[];
  evidence: string | null;
}

export function extractLanguageClues(text: string): LanguageClues {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim());
  const matches = sentences.filter((sentence) =>
    LANGUAGE_NAMES.some(([, pattern]) => pattern.test(sentence)),
  );
  const requirements = LANGUAGE_NAMES.filter(([, pattern]) =>
    matches.some((sentence) => pattern.test(sentence)),
  ).map(([language]) => language);
  return { requirements, evidence: matches[0]?.slice(0, 320) ?? null };
}
