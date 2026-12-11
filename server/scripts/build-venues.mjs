#!/usr/bin/env node
// Builds server/src/data/venues.json: major-league venues with coordinates,
// used by photo-scan.service to turn a photo's GPS fix into "you were at X".
//
// Coordinates come from OpenStreetMap Nominatim (1 request/second, per its
// usage policy). Re-run when teams move or venues are added:
//   node server/scripts/build-venues.mjs            (geocodes only new venues)
//   node server/scripts/build-venues.mjs --refresh  (re-geocodes everything)
// Entries that fail to geocode are reported and kept from the previous file.
//
// Seed rows: [name, region, teams ("League:Team"), geocode query override?, options?]
// Venues with no teams are concert venues; every venue is checked for concerts.
// options.radiusM widens the match radius for big sites (festival grounds).
// options.lat/lng pin coordinates by hand where OSM search can't find the venue
// (verify with a reverse lookup before adding).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '../src/data/venues.json');
const REFRESH = process.argv.includes('--refresh');

// [venue name, city/region for geocoding, teams as "League:Team Name", optional query override]
const SEED = [
  // ── NFL stadiums (several shared with MLS) ──
  ['State Farm Stadium', 'Glendale, Arizona', ['NFL:Arizona Cardinals']],
  ['Mercedes-Benz Stadium', 'Atlanta, Georgia', ['NFL:Atlanta Falcons', 'MLS:Atlanta United']],
  ['M&T Bank Stadium', 'Baltimore, Maryland', ['NFL:Baltimore Ravens']],
  ['Highmark Stadium', 'Orchard Park, New York', ['NFL:Buffalo Bills']],
  ['Bank of America Stadium', 'Charlotte, North Carolina', ['NFL:Carolina Panthers', 'MLS:Charlotte FC']],
  ['Soldier Field', 'Chicago, Illinois', ['NFL:Chicago Bears', 'MLS:Chicago Fire']],
  ['Paycor Stadium', 'Cincinnati, Ohio', ['NFL:Cincinnati Bengals']],
  ['Huntington Bank Field', 'Cleveland, Ohio', ['NFL:Cleveland Browns']],
  ['AT&T Stadium', 'Arlington, Texas', ['NFL:Dallas Cowboys']],
  ['Empower Field at Mile High', 'Denver, Colorado', ['NFL:Denver Broncos']],
  ['Ford Field', 'Detroit, Michigan', ['NFL:Detroit Lions']],
  ['Lambeau Field', 'Green Bay, Wisconsin', ['NFL:Green Bay Packers']],
  ['NRG Stadium', 'Houston, Texas', ['NFL:Houston Texans']],
  ['Lucas Oil Stadium', 'Indianapolis, Indiana', ['NFL:Indianapolis Colts']],
  ['EverBank Stadium', 'Jacksonville, Florida', ['NFL:Jacksonville Jaguars']],
  ['Arrowhead Stadium', 'Kansas City, Missouri', ['NFL:Kansas City Chiefs']],
  ['Allegiant Stadium', 'Paradise, Nevada', ['NFL:Las Vegas Raiders']],
  ['SoFi Stadium', 'Inglewood, California', ['NFL:Los Angeles Rams', 'NFL:Los Angeles Chargers']],
  ['Hard Rock Stadium', 'Miami Gardens, Florida', ['NFL:Miami Dolphins']],
  ['U.S. Bank Stadium', 'Minneapolis, Minnesota', ['NFL:Minnesota Vikings']],
  ['Gillette Stadium', 'Foxborough, Massachusetts', ['NFL:New England Patriots', 'MLS:New England Revolution']],
  ['Caesars Superdome', 'New Orleans, Louisiana', ['NFL:New Orleans Saints']],
  ['MetLife Stadium', 'East Rutherford, New Jersey', ['NFL:New York Giants', 'NFL:New York Jets']],
  ['Lincoln Financial Field', 'Philadelphia, Pennsylvania', ['NFL:Philadelphia Eagles']],
  ['Acrisure Stadium', 'Pittsburgh, Pennsylvania', ['NFL:Pittsburgh Steelers']],
  ["Levi's Stadium", 'Santa Clara, California', ['NFL:San Francisco 49ers']],
  ['Lumen Field', 'Seattle, Washington', ['NFL:Seattle Seahawks', 'MLS:Seattle Sounders']],
  ['Raymond James Stadium', 'Tampa, Florida', ['NFL:Tampa Bay Buccaneers']],
  ['Nissan Stadium', 'Nashville, Tennessee', ['NFL:Tennessee Titans']],
  ['Northwest Stadium', 'Landover, Maryland', ['NFL:Washington Commanders']],

  // ── MLB ballparks ──
  ['Chase Field', 'Phoenix, Arizona', ['MLB:Arizona Diamondbacks']],
  ['Truist Park', 'Atlanta, Georgia', ['MLB:Atlanta Braves']],
  ['Oriole Park at Camden Yards', 'Baltimore, Maryland', ['MLB:Baltimore Orioles']],
  ['Fenway Park', 'Boston, Massachusetts', ['MLB:Boston Red Sox']],
  ['Wrigley Field', 'Chicago, Illinois', ['MLB:Chicago Cubs']],
  ['Rate Field', 'Chicago, Illinois', ['MLB:Chicago White Sox']],
  ['Great American Ball Park', 'Cincinnati, Ohio', ['MLB:Cincinnati Reds']],
  ['Progressive Field', 'Cleveland, Ohio', ['MLB:Cleveland Guardians']],
  ['Coors Field', 'Denver, Colorado', ['MLB:Colorado Rockies']],
  ['Comerica Park', 'Detroit, Michigan', ['MLB:Detroit Tigers']],
  ['Daikin Park', 'Houston, Texas', ['MLB:Houston Astros']],
  ['Kauffman Stadium', 'Kansas City, Missouri', ['MLB:Kansas City Royals']],
  ['Angel Stadium', 'Anaheim, California', ['MLB:Los Angeles Angels']],
  ['Dodger Stadium', 'Los Angeles, California', ['MLB:Los Angeles Dodgers']],
  ['loanDepot park', 'Miami, Florida', ['MLB:Miami Marlins']],
  ['American Family Field', 'Milwaukee, Wisconsin', ['MLB:Milwaukee Brewers']],
  ['Target Field', 'Minneapolis, Minnesota', ['MLB:Minnesota Twins']],
  ['Citi Field', 'Queens, New York', ['MLB:New York Mets']],
  ['Yankee Stadium', 'Bronx, New York', ['MLB:New York Yankees', 'MLS:New York City FC']],
  ['Oakland Coliseum', 'Oakland, California', ['MLB:Oakland Athletics']],
  ['Sutter Health Park', 'West Sacramento, California', ['MLB:Athletics']],
  ['Citizens Bank Park', 'Philadelphia, Pennsylvania', ['MLB:Philadelphia Phillies']],
  ['PNC Park', 'Pittsburgh, Pennsylvania', ['MLB:Pittsburgh Pirates']],
  ['Petco Park', 'San Diego, California', ['MLB:San Diego Padres']],
  ['Oracle Park', 'San Francisco, California', ['MLB:San Francisco Giants']],
  ['T-Mobile Park', 'Seattle, Washington', ['MLB:Seattle Mariners']],
  ['Busch Stadium', 'St. Louis, Missouri', ['MLB:St. Louis Cardinals']],
  ['Tropicana Field', 'St. Petersburg, Florida', ['MLB:Tampa Bay Rays']],
  ['George M. Steinbrenner Field', 'Tampa, Florida', ['MLB:Tampa Bay Rays']],
  ['Globe Life Field', 'Arlington, Texas', ['MLB:Texas Rangers']],
  ['Rogers Centre', 'Toronto, Ontario', ['MLB:Toronto Blue Jays']],
  ['Nationals Park', 'Washington, D.C.', ['MLB:Washington Nationals']],

  // ── NBA / NHL arenas ──
  ['State Farm Arena', 'Atlanta, Georgia', ['NBA:Atlanta Hawks']],
  ['TD Garden', 'Boston, Massachusetts', ['NBA:Boston Celtics', 'NHL:Boston Bruins']],
  ['Barclays Center', 'Brooklyn, New York', ['NBA:Brooklyn Nets']],
  ['Spectrum Center', 'Charlotte, North Carolina', ['NBA:Charlotte Hornets']],
  ['United Center', 'Chicago, Illinois', ['NBA:Chicago Bulls', 'NHL:Chicago Blackhawks']],
  ['Rocket Arena', 'Cleveland, Ohio', ['NBA:Cleveland Cavaliers'], 'Rocket Mortgage FieldHouse, Cleveland, Ohio'],
  ['American Airlines Center', 'Dallas, Texas', ['NBA:Dallas Mavericks', 'NHL:Dallas Stars']],
  ['Ball Arena', 'Denver, Colorado', ['NBA:Denver Nuggets', 'NHL:Colorado Avalanche']],
  ['Little Caesars Arena', 'Detroit, Michigan', ['NBA:Detroit Pistons', 'NHL:Detroit Red Wings']],
  ['Chase Center', 'San Francisco, California', ['NBA:Golden State Warriors']],
  ['Toyota Center', 'Houston, Texas', ['NBA:Houston Rockets']],
  ['Gainbridge Fieldhouse', 'Indianapolis, Indiana', ['NBA:Indiana Pacers']],
  ['Intuit Dome', 'Inglewood, California', ['NBA:Los Angeles Clippers']],
  ['Crypto.com Arena', 'Los Angeles, California', ['NBA:Los Angeles Lakers', 'NBA:Los Angeles Clippers', 'NHL:Los Angeles Kings']],
  ['FedExForum', 'Memphis, Tennessee', ['NBA:Memphis Grizzlies']],
  ['Kaseya Center', 'Miami, Florida', ['NBA:Miami Heat']],
  ['Fiserv Forum', 'Milwaukee, Wisconsin', ['NBA:Milwaukee Bucks']],
  ['Target Center', 'Minneapolis, Minnesota', ['NBA:Minnesota Timberwolves']],
  ['Smoothie King Center', 'New Orleans, Louisiana', ['NBA:New Orleans Pelicans']],
  ['Madison Square Garden', 'New York, New York', ['NBA:New York Knicks', 'NHL:New York Rangers']],
  ['Paycom Center', 'Oklahoma City, Oklahoma', ['NBA:Oklahoma City Thunder']],
  ['Kia Center', 'Orlando, Florida', ['NBA:Orlando Magic']],
  ['Wells Fargo Center', 'Philadelphia, Pennsylvania', ['NBA:Philadelphia 76ers', 'NHL:Philadelphia Flyers']],
  ['Footprint Center', 'Phoenix, Arizona', ['NBA:Phoenix Suns'], null, { lat: 33.4457, lng: -112.0712 }],
  ['Moda Center', 'Portland, Oregon', ['NBA:Portland Trail Blazers']],
  ['Golden 1 Center', 'Sacramento, California', ['NBA:Sacramento Kings']],
  ['Frost Bank Center', 'San Antonio, Texas', ['NBA:San Antonio Spurs']],
  ['Scotiabank Arena', 'Toronto, Ontario', ['NBA:Toronto Raptors', 'NHL:Toronto Maple Leafs']],
  ['Delta Center', 'Salt Lake City, Utah', ['NBA:Utah Jazz', 'NHL:Utah Hockey Club', 'NHL:Utah Mammoth']],
  ['Capital One Arena', 'Washington, D.C.', ['NBA:Washington Wizards', 'NHL:Washington Capitals']],
  ['Honda Center', 'Anaheim, California', ['NHL:Anaheim Ducks']],
  ['KeyBank Center', 'Buffalo, New York', ['NHL:Buffalo Sabres']],
  ['Scotiabank Saddledome', 'Calgary, Alberta', ['NHL:Calgary Flames']],
  ['Lenovo Center', 'Raleigh, North Carolina', ['NHL:Carolina Hurricanes']],
  ['Nationwide Arena', 'Columbus, Ohio', ['NHL:Columbus Blue Jackets']],
  ['Rogers Place', 'Edmonton, Alberta', ['NHL:Edmonton Oilers']],
  ['Amerant Bank Arena', 'Sunrise, Florida', ['NHL:Florida Panthers']],
  ['Xcel Energy Center', 'Saint Paul, Minnesota', ['NHL:Minnesota Wild']],
  ['Bell Centre', 'Montreal, Quebec', ['NHL:Montreal Canadiens']],
  ['Bridgestone Arena', 'Nashville, Tennessee', ['NHL:Nashville Predators']],
  ['Prudential Center', 'Newark, New Jersey', ['NHL:New Jersey Devils']],
  ['UBS Arena', 'Elmont, New York', ['NHL:New York Islanders']],
  ['Canadian Tire Centre', 'Ottawa, Ontario', ['NHL:Ottawa Senators']],
  ['PPG Paints Arena', 'Pittsburgh, Pennsylvania', ['NHL:Pittsburgh Penguins']],
  ['SAP Center', 'San Jose, California', ['NHL:San Jose Sharks']],
  ['Climate Pledge Arena', 'Seattle, Washington', ['NHL:Seattle Kraken']],
  ['Enterprise Center', 'St. Louis, Missouri', ['NHL:St. Louis Blues']],
  ['Benchmark International Arena', 'Tampa, Florida', ['NHL:Tampa Bay Lightning'], 'Amalie Arena, Tampa, Florida'],
  ['Rogers Arena', 'Vancouver, British Columbia', ['NHL:Vancouver Canucks']],
  ['T-Mobile Arena', 'Paradise, Nevada', ['NHL:Vegas Golden Knights']],
  ['Canada Life Centre', 'Winnipeg, Manitoba', ['NHL:Winnipeg Jets']],

  // ── MLS soccer-specific stadiums ──
  ['Q2 Stadium', 'Austin, Texas', ['MLS:Austin FC'], null, { lat: 30.3878, lng: -97.7195 }],
  ['TQL Stadium', 'Cincinnati, Ohio', ['MLS:FC Cincinnati']],
  ["Dick's Sporting Goods Park", 'Commerce City, Colorado', ['MLS:Colorado Rapids']],
  ['Lower.com Field', 'Columbus, Ohio', ['MLS:Columbus Crew']],
  ['Audi Field', 'Washington, D.C.', ['MLS:DC United']],
  ['Toyota Stadium', 'Frisco, Texas', ['MLS:FC Dallas']],
  ['Shell Energy Stadium', 'Houston, Texas', ['MLS:Houston Dynamo']],
  ['Chase Stadium', 'Fort Lauderdale, Florida', ['MLS:Inter Miami']],
  ['Dignity Health Sports Park', 'Carson, California', ['MLS:LA Galaxy']],
  ['BMO Stadium', 'Los Angeles, California', ['MLS:Los Angeles FC']],
  ['Allianz Field', 'Saint Paul, Minnesota', ['MLS:Minnesota United']],
  ['Stade Saputo', 'Montreal, Quebec', ['MLS:CF Montreal']],
  ['Geodis Park', 'Nashville, Tennessee', ['MLS:Nashville SC']],
  ['Sports Illustrated Stadium', 'Harrison, New Jersey', ['MLS:New York Red Bulls'], 'Red Bull Arena, Harrison, New Jersey'],
  ['Inter&Co Stadium', 'Orlando, Florida', ['MLS:Orlando City']],
  ['Subaru Park', 'Chester, Pennsylvania', ['MLS:Philadelphia Union']],
  ['Providence Park', 'Portland, Oregon', ['MLS:Portland Timbers']],
  ['America First Field', 'Sandy, Utah', ['MLS:Real Salt Lake']],
  ['PayPal Park', 'San Jose, California', ['MLS:San Jose Earthquakes']],
  ["Children's Mercy Park", 'Kansas City, Kansas', ['MLS:Sporting Kansas City'], null, { lat: 39.1218, lng: -94.8233 }],
  ['Energizer Park', 'St. Louis, Missouri', ['MLS:St. Louis City'], 'CityPark, St. Louis, Missouri'],
  ['BMO Field', 'Toronto, Ontario', ['MLS:Toronto FC']],
  ['BC Place', 'Vancouver, British Columbia', ['MLS:Vancouver Whitecaps']],
  ['Snapdragon Stadium', 'San Diego, California', ['MLS:San Diego FC']],

  // ── Concert venues (no home team) ──
  ['Red Rocks Amphitheatre', 'Morrison, Colorado', []],
  ['Hollywood Bowl', 'Los Angeles, California', []],
  ['Greek Theatre', 'Los Angeles, California', [], 'Greek Theatre, Griffith Park, Los Angeles'],
  ['Kia Forum', 'Inglewood, California', [], 'The Forum, Inglewood, California'],
  ['Hollywood Palladium', 'Los Angeles, California', []],
  ['The Wiltern', 'Los Angeles, California', []],
  ['Shrine Auditorium', 'Los Angeles, California', []],
  ['Empire Polo Club', 'Indio, California', [], null, { radiusM: 1500 }],
  ['Santa Barbara Bowl', 'Santa Barbara, California', []],
  ['The Fillmore', 'San Francisco, California', [], 'Fillmore Auditorium, San Francisco'],
  ['Bill Graham Civic Auditorium', 'San Francisco, California', []],
  ['Hearst Greek Theatre', 'Berkeley, California', [], 'Hearst Greek Theatre, Berkeley'],
  ['Shoreline Amphitheatre', 'Mountain View, California', []],
  ['Gorge Amphitheatre', 'George, Washington', [], null, { radiusM: 1000, lat: 47.1013, lng: -119.9958 }],
  ['Paramount Theatre', 'Seattle, Washington', []],
  ['Sphere', 'Paradise, Nevada', [], 'Sphere, Las Vegas'],
  ['Dolby Live', 'Paradise, Nevada', [], 'Dolby Live, Park MGM, Las Vegas'],
  ['Moody Center', 'Austin, Texas', []],
  ['ACL Live at The Moody Theater', 'Austin, Texas', [], 'Moody Theater, Austin, Texas'],
  ['Zilker Park', 'Austin, Texas', [], null, { radiusM: 900 }],
  ['Ryman Auditorium', 'Nashville, Tennessee', []],
  ['Grand Ole Opry House', 'Nashville, Tennessee', []],
  ['Fox Theatre', 'Atlanta, Georgia', [], 'Fox Theatre, Peachtree Street, Atlanta'],
  ['Chicago Theatre', 'Chicago, Illinois', [], 'The Chicago Theatre, State Street, Chicago'],
  ['Aragon Ballroom', 'Chicago, Illinois', []],
  ['The Salt Shed', 'Chicago, Illinois', [], 'Salt Shed, Chicago'],
  ['Grant Park', 'Chicago, Illinois', [], null, { radiusM: 900 }],
  ['Radio City Music Hall', 'New York, New York', []],
  ['Beacon Theatre', 'New York, New York', []],
  ['Terminal 5', 'New York, New York', [], 'Terminal 5, West 56th Street, New York'],
  ['Brooklyn Paramount', 'Brooklyn, New York', []],
  ['Kings Theatre', 'Brooklyn, New York', []],
  ['Forest Hills Stadium', 'Queens, New York', []],
  ['Northwell at Jones Beach Theater', 'Wantagh, New York', [], 'Jones Beach Theater, Wantagh'],
  ['Saratoga Performing Arts Center', 'Saratoga Springs, New York', []],
  ['MGM Music Hall at Fenway', 'Boston, Massachusetts', [], null, { lat: 42.3463, lng: -71.0952 }],
  ['Xfinity Center', 'Mansfield, Massachusetts', []],
  ['The Anthem', 'Washington, D.C.', [], 'The Anthem, Maine Avenue, Washington'],
  ['9:30 Club', 'Washington, D.C.', []],
  ['Merriweather Post Pavilion', 'Columbia, Maryland', []],
  ['The Mann', 'Philadelphia, Pennsylvania', [], 'Mann Center for the Performing Arts, Philadelphia'],
];

// Former / alternate names, so concert listings under an old sponsor name still match.
const ALIASES = {
  'State Farm Stadium': ['University of Phoenix Stadium'],
  'Huntington Bank Field': ['FirstEnergy Stadium', 'Cleveland Browns Stadium'],
  'AT&T Stadium': ['Cowboys Stadium'],
  'Highmark Stadium': ['Ralph Wilson Stadium', 'New Era Field', 'Bills Stadium'],
  'Paycor Stadium': ['Paul Brown Stadium'],
  'Empower Field at Mile High': ['Sports Authority Field at Mile High', 'Broncos Stadium at Mile High', 'Invesco Field at Mile High'],
  'NRG Stadium': ['Reliant Stadium'],
  'EverBank Stadium': ['TIAA Bank Field', 'EverBank Field'],
  'Arrowhead Stadium': ['GEHA Field at Arrowhead Stadium'],
  'Caesars Superdome': ['Mercedes-Benz Superdome', 'Louisiana Superdome'],
  'Acrisure Stadium': ['Heinz Field'],
  'Lumen Field': ['CenturyLink Field', 'Qwest Field'],
  'Northwest Stadium': ['FedExField', 'FedEx Field'],
  'Rate Field': ['Guaranteed Rate Field', 'U.S. Cellular Field'],
  'Daikin Park': ['Minute Maid Park'],
  'loanDepot park': ['Marlins Park'],
  'American Family Field': ['Miller Park'],
  'Oakland Coliseum': ['RingCentral Coliseum', 'Oakland-Alameda County Coliseum'],
  'Oracle Park': ['AT&T Park'],
  'T-Mobile Park': ['Safeco Field'],
  'State Farm Arena': ['Philips Arena'],
  'Spectrum Center': ['Time Warner Cable Arena'],
  'Rocket Arena': ['Rocket Mortgage FieldHouse', 'Quicken Loans Arena'],
  'Ball Arena': ['Pepsi Center'],
  'Gainbridge Fieldhouse': ['Bankers Life Fieldhouse'],
  'Crypto.com Arena': ['Staples Center'],
  'Kaseya Center': ['FTX Arena', 'American Airlines Arena'],
  'Paycom Center': ['Chesapeake Energy Arena'],
  'Kia Center': ['Amway Center'],
  'Wells Fargo Center': ['Xfinity Mobile Arena'],
  'Footprint Center': ['Talking Stick Resort Arena', 'Mortgage Matchup Center'],
  'Frost Bank Center': ['AT&T Center'],
  'Scotiabank Arena': ['Air Canada Centre'],
  'Delta Center': ['Vivint Arena', 'Vivint Smart Home Arena'],
  'Capital One Arena': ['Verizon Center'],
  'Lenovo Center': ['PNC Arena'],
  'Amerant Bank Arena': ['FLA Live Arena', 'BB&T Center'],
  'Xcel Energy Center': ['Grand Casino Arena'],
  'Climate Pledge Arena': ['KeyArena'],
  'Benchmark International Arena': ['Amalie Arena'],
  'Canada Life Centre': ['Bell MTS Place', 'MTS Centre'],
  'Lower.com Field': ['ScottsMiracle-Gro Field'],
  'Shell Energy Stadium': ['BBVA Stadium'],
  'Dignity Health Sports Park': ['StubHub Center'],
  'BMO Stadium': ['Banc of California Stadium'],
  'Sports Illustrated Stadium': ['Red Bull Arena'],
  'Inter&Co Stadium': ['Exploria Stadium', 'Orlando City Stadium'],
  'America First Field': ['Rio Tinto Stadium'],
  'PayPal Park': ['Earthquakes Stadium'],
  'Energizer Park': ['CityPark'],
  'Kia Forum': ['The Forum', 'Great Western Forum'],
  'Dolby Live': ['Park Theater'],
  'Xfinity Center': ['Comcast Center', 'Great Woods'],
  'Northwell at Jones Beach Theater': ['Jones Beach Theater', 'Nikon at Jones Beach Theater'],
  'Sphere': ['MSG Sphere'],
  'The Mann': ['Mann Center for the Performing Arts', 'Mann Music Center'],
  'Empire Polo Club': ['Coachella'],
};

// IANA time zone by state/province (last part of the region). Photo times from
// the iOS library are absolute instants; the venue's zone turns them into the
// local date/time that schedules use. Every seeded region is single-zone for
// the venues listed (e.g. Nashville and Memphis are both Central).
const TIME_ZONES = {
  Arizona: 'America/Phoenix',
  Georgia: 'America/New_York', Maryland: 'America/New_York', 'New York': 'America/New_York',
  'North Carolina': 'America/New_York', Ohio: 'America/New_York', Michigan: 'America/New_York',
  Florida: 'America/New_York', Massachusetts: 'America/New_York', 'New Jersey': 'America/New_York',
  Pennsylvania: 'America/New_York', 'D.C.': 'America/New_York',
  Indiana: 'America/Indiana/Indianapolis',
  Illinois: 'America/Chicago', Texas: 'America/Chicago', Wisconsin: 'America/Chicago',
  Missouri: 'America/Chicago', Minnesota: 'America/Chicago', Louisiana: 'America/Chicago',
  Tennessee: 'America/Chicago', Kansas: 'America/Chicago', Oklahoma: 'America/Chicago',
  Colorado: 'America/Denver', Utah: 'America/Denver',
  Nevada: 'America/Los_Angeles', California: 'America/Los_Angeles',
  Washington: 'America/Los_Angeles', Oregon: 'America/Los_Angeles',
  Ontario: 'America/Toronto', Quebec: 'America/Toronto', Alberta: 'America/Edmonton',
  'British Columbia': 'America/Vancouver', Manitoba: 'America/Winnipeg',
};

function timeZoneFor(region) {
  const state = region.split(',').pop().trim();
  const zone = TIME_ZONES[state];
  if (!zone) throw new Error(`No time zone for region "${region}"; add "${state}" to TIME_ZONES`);
  return zone;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function geocode(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'stub-venue-builder/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const [hit] = await res.json();
  return hit ? { lat: Number(Number(hit.lat).toFixed(5)), lng: Number(Number(hit.lon).toFixed(5)), osmName: hit.display_name } : null;
}

// Reject hits outside the venue's state/province (e.g. a same-named stadium abroad).
function inRegion(hit, region) {
  const name = hit.osmName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const parts = region.split(',').map((s) => s.trim().toLowerCase());
  const state = parts[parts.length - 1] === 'd.c.' ? 'district of columbia' : parts[parts.length - 1];
  return name.includes(state);
}

const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
const prevByName = new Map(previous.map((v) => [v.name, v]));
const venues = [];
const failed = [];

for (const [name, region, teamSpecs, override, opts = {}] of SEED) {
  const teams = teamSpecs.map((s) => {
    const [league, ...rest] = s.split(':');
    return { league, name: rest.join(':') };
  });
  const extra = {
    tz: timeZoneFor(region),
    ...(ALIASES[name] ? { aliases: ALIASES[name] } : {}),
    ...(opts.radiusM ? { radiusM: opts.radiusM } : {}),
  };
  const prev = prevByName.get(name);
  if (opts.lat !== undefined && opts.lng !== undefined) {
    venues.push({ name, city: region, lat: opts.lat, lng: opts.lng, teams, ...extra });
    continue;
  }
  if (prev && !REFRESH) {
    venues.push({ name, city: region, lat: prev.lat, lng: prev.lng, teams, ...extra });
    continue;
  }
  const queries = [override, `${name}, ${region}`].filter(Boolean);
  let hit = null;
  for (const q of queries) {
    try { hit = await geocode(q); } catch (err) { console.warn(`  ${q}: ${err.message}`); }
    await sleep(1100);
    if (hit && !inRegion(hit, region)) {
      console.log(`  rejected ${q} -> ${hit.osmName.slice(0, 70)} (outside ${region})`);
      hit = null;
    }
    if (hit) break;
  }
  if (hit) {
    venues.push({ name, city: region, lat: hit.lat, lng: hit.lng, teams, ...extra });
    console.log(`ok   ${name} -> ${hit.lat}, ${hit.lng}  (${hit.osmName.slice(0, 70)})`);
  } else if (prevByName.has(name)) {
    venues.push({ name, city: region, lat: prev.lat, lng: prev.lng, teams, ...extra });
    console.log(`kept ${name} (geocode failed, using previous coordinates)`);
  } else {
    failed.push(name);
    console.log(`FAIL ${name}`);
  }
}

fs.writeFileSync(OUT, JSON.stringify(venues, null, 2) + '\n');
console.log(`\nWrote ${venues.length} venues to ${path.relative(process.cwd(), OUT)}`);
if (failed.length) {
  console.log(`Failed to geocode (${failed.length}): ${failed.join(', ')}`);
  process.exitCode = 1;
}
