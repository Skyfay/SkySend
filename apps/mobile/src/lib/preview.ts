/** Small pictures of files, made on this device. */
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File } from "expo-file-system";
import { getThumbnailAsync } from "expo-video-thumbnails";
import { isAlbum, isImage, isVideo } from "./names";

/** One request per video, kept for as long as the app runs. */
const frames = new Map<string, Promise<string | null>>();

/**
 * Where to look for a frame, in milliseconds. iOS takes only the frame at exactly this time, and
 * a video whose picture starts a little later has none at zero. Beyond the end it takes the last.
 */
const FRAME_TIMES = [0, 1000, 24 * 3_600_000];

async function makeFrame(uri: string): Promise<string | null> {
  for (const time of FRAME_TIMES) {
    try {
      return (await getThumbnailAsync(uri, { time, quality: 0.7 })).uri;
    } catch {
      // The next time may have one.
    }
  }
  return null;
}

/** An early frame of a video as a picture in the cache, null when this device cannot read it. */
export function videoFrame(uri: string): Promise<string | null> {
  let frame = frames.get(uri);
  if (!frame) {
    frame = makeFrame(uri);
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
 * A small version of the first photo or video for the list of links. Undefined when no picture
 * can stand for the files, or when it does not work, since nothing depends on it.
 */
export async function smallPicture(
  files: ReadonlyArray<{ uri: string; name: string; image: boolean }>,
): Promise<string | undefined> {
  if (files.length > 1 && !isAlbum(files.map(({ name }) => name))) return undefined;
  for (const file of files) {
    if (!file.image && !isImage(file.name) && !isVideo(file.name)) continue;
    const source = isVideo(file.name) ? await videoFrame(file.uri) : file.uri;
    const small = source && (await shrink(source));
    if (small) return small;
  }
  return undefined;
}

async function shrink(source: string): Promise<string | undefined> {
  try {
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
