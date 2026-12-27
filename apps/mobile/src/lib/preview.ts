/** Small pictures of files, made on this device. */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import { getThumbnailAsync } from "expo-video-thumbnails";
import { isImage, isVideo } from "./names";

/** One request per video, kept for as long as the app runs. */
const frames = new Map<string, Promise<string | null>>();

/** The first frame of a video as a picture in the cache, null when this device cannot read it. */
export function videoFrame(uri: string): Promise<string | null> {
  let frame = frames.get(uri);
  if (!frame) {
    frame = getThumbnailAsync(uri, { time: 0, quality: 0.7 }).then(
      (picture) => picture.uri,
      () => null,
    );
    frames.set(uri, frame);
  }
  return frame;
}

/** Deletes the frames of videos that go themselves, since a frame shows what was in them. */
export function dropFrames(uris: Iterable<string>): void {
  for (const uri of uris) {
    const frame = frames.get(uri);
    frames.delete(uri);
    void frame?.then((picture) => {
      try {
        if (picture) new File(picture).delete();
      } catch {
        // It is gone already.
      }
    });
  }
}

/** Wide enough for the head of a sheet, small enough to lie in the list of links. */
const WIDTH = 480;

/**
 * A small version of the first photo or video for the list of links. Undefined without one, or
 * when it does not work, since nothing depends on it.
 */
export async function smallPicture(
  files: ReadonlyArray<{ uri: string; name: string; image: boolean }>,
): Promise<string | undefined> {
  const file = files.find(({ name, image }) => image || isImage(name) || isVideo(name));
  if (!file) return undefined;
  try {
    const source = isVideo(file.name) ? await videoFrame(file.uri) : file.uri;
    if (!source) return undefined;
    const picture = await ImageManipulator.manipulate(source)
      .resize({ width: WIDTH })
      .renderAsync();
    const saved = await picture.saveAsync({
      base64: true,
      compress: 0.5,
      format: SaveFormat.JPEG,
    });
    // The one in the list is encrypted, so the plain copy in the cache goes at once.
    new File(saved.uri).delete();
    return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : undefined;
  } catch {
    return undefined;
  }
}
