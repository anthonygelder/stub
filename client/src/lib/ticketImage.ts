// Shrinks a ticket photo before upload: phone photos are 3-12 MB, the server
// takes 5 MB, and ~1600 px on the long side is plenty to read a ticket.

const MAX_SIDE = 1600;

/** A JPEG data URL of the photo, at most MAX_SIDE px on its long side. */
export async function prepareTicketImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not open that image'));
      el.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not open that image');
    // The browser applies EXIF orientation when drawing, so sideways phone photos come out upright.
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
