import Foundation
import Capacitor
import Photos
import CoreLocation

/// Reads where and when photos in the library were taken, for Stub's photo scan.
///
/// Only asset metadata is read (PHAsset.location / creationDate); image data is
/// never loaded, so a scan of tens of thousands of photos takes a second or two.
/// With "Limited" access iOS only exposes the photos the user chose.
@objc(PhotoLocationsPlugin)
public class PhotoLocationsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhotoLocationsPlugin"
    public let jsName = "PhotoLocations"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scanLibrary", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "chooseMorePhotos", returnType: CAPPluginReturnPromise),
    ]

    @objc func checkAccess(_ call: CAPPluginCall) {
        call.resolve(["access": Self.describe(PHPhotoLibrary.authorizationStatus(for: .readWrite))])
    }

    /// Asks for access if needed, then returns one point per photo with a location:
    /// `{ points: [{ lat, lng, timestamp }], access, scanned }`.
    /// Options: `since` (ms since epoch) only returns photos taken after it.
    @objc func scanLibrary(_ call: CAPPluginCall) {
        let since = call.getDouble("since")
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            let access = Self.describe(status)
            guard status == .authorized || status == .limited else {
                call.resolve(["points": [], "access": access, "scanned": 0])
                return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                let (points, scanned) = Self.readPoints(since: since)
                call.resolve(["points": points, "access": access, "scanned": scanned])
            }
        }
    }

    /// With Limited access, reopens iOS's picker so the user can share more photos.
    @objc func chooseMorePhotos(_ call: CAPPluginCall) {
        #if os(iOS)
        DispatchQueue.main.async {
            guard let controller = self.bridge?.viewController else {
                call.reject("No view controller to present from")
                return
            }
            if #available(iOS 15, *) {
                PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: controller) { _ in
                    call.resolve()
                }
            } else {
                PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: controller)
                call.resolve()
            }
        }
        #else
        call.reject("Only available on iOS")
        #endif
    }

    static func readPoints(since: Double?) -> (points: [[String: Any]], scanned: Int) {
        let options = PHFetchOptions()
        var predicates = [NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)]
        if let since = since {
            predicates.append(NSPredicate(format: "creationDate > %@", Date(timeIntervalSince1970: since / 1000) as NSDate))
        }
        options.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: predicates)

        let assets = PHAsset.fetchAssets(with: options)
        var seen = Set<String>()
        var points: [[String: Any]] = []
        assets.enumerateObjects { asset, _, _ in
            guard let location = asset.location, let taken = asset.creationDate else { return }
            let c = location.coordinate
            guard CLLocationCoordinate2DIsValid(c), !(c.latitude == 0 && c.longitude == 0) else { return }
            // Bursts and near-duplicates: ~10 m and one minute is plenty for venue matching.
            let key = String(format: "%.4f,%.4f,%d", c.latitude, c.longitude, Int(taken.timeIntervalSince1970 / 60))
            guard seen.insert(key).inserted else { return }
            points.append([
                "lat": c.latitude,
                "lng": c.longitude,
                "timestamp": (taken.timeIntervalSince1970 * 1000).rounded(),
            ])
        }
        return (points, assets.count)
    }

    static func describe(_ status: PHAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "full"
        case .limited: return "limited"
        case .denied, .restricted: return "denied"
        case .notDetermined: return "prompt"
        @unknown default: return "denied"
        }
    }
}
