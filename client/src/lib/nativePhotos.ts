import { registerPlugin } from '@capacitor/core';

/** Photo-library access as iOS reports it. */
export type PhotoAccess = 'full' | 'limited' | 'denied' | 'prompt';

export interface LibraryPoint {
  lat: number;
  lng: number;
  /** Capture instant, ms since epoch (UTC). */
  timestamp: number;
}

/**
 * Native side: client/native/photo-locations (Swift). Only available inside the
 * iOS app; on the web, calls reject as unimplemented, so check isNativeApp first.
 */
export interface PhotoLocationsPlugin {
  checkAccess(): Promise<{ access: PhotoAccess }>;
  /** Asks for access if needed. Returns [] points when access is denied. */
  scanLibrary(options?: { since?: number }): Promise<{ points: LibraryPoint[]; access: PhotoAccess; scanned: number }>;
  /** With limited access, reopens iOS's picker so the user can share more photos. */
  chooseMorePhotos(): Promise<void>;
}

export const PhotoLocations = registerPlugin<PhotoLocationsPlugin>('PhotoLocations');
