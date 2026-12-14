// Country and US-state outlines for the venue map. Bundled with the app (no
// tile server or API key) and fetched only when a map is first shown.
import { feature, mesh } from 'topojson-client';
import type { FeatureCollection, MultiLineString } from 'geojson';
import worldUrl from 'world-atlas/countries-50m.json?url';
import statesUrl from 'us-atlas/states-10m.json?url';

export interface Basemap {
  countries: FeatureCollection;
  /** Borders between US states, when asked for. */
  states?: MultiLineString;
}

const cache = new Map<string, Promise<any>>();
const load = (url: string) => {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Map data HTTP ${r.status}`);
      return r.json();
    }).catch((err) => { cache.delete(url); throw err; }));
  }
  return cache.get(url)!;
};

export async function loadBasemap(withStates: boolean): Promise<Basemap> {
  const [world, us] = await Promise.all([load(worldUrl), withStates ? load(statesUrl) : null]);
  return {
    countries: feature(world, world.objects.countries) as unknown as FeatureCollection,
    ...(us && { states: mesh(us, us.objects.states, (a: any, b: any) => a !== b) as MultiLineString }),
  };
}
