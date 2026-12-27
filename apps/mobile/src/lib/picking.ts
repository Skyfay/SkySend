/** The ways files come into the app: the photo library, the camera and the files of the system. */
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { pickedFile, type PickedFile } from "./files";
import { photoName } from "./names";
import { DeniedError } from "./problems";

/** The app may not use the camera. */
export class CameraDeniedError extends DeniedError {}

export type Source = "photos" | "camera" | "files";

/** The original as it is, nothing is converted or made smaller. */
const AS_IT_IS = {
  quality: 1,
  preferredAssetRepresentationMode:
    ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
} as const;

async function fromPhotos(): Promise<PickedFile[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    ...AS_IT_IS,
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.fileName ?? asset.uri.split("/").pop()!, {
      image: asset.type === "image",
      photo: true,
    }),
  );
}

async function fromCamera(): Promise<PickedFile[]> {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync();
  if (!granted) throw new CameraDeniedError();
  const result = await ImagePicker.launchCameraAsync({ ...AS_IT_IS, mediaTypes: ["images"] });
  if (result.canceled) return [];
  // The camera names a photo by a random number, which says nothing to who gets it.
  return result.assets.map(({ uri }) =>
    pickedFile(uri, photoName(uri, new Date()), { image: true, photo: true }),
  );
}

async function fromFiles(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) =>
    pickedFile(asset.uri, asset.name, {
      image: asset.mimeType?.startsWith("image/") ?? false,
      photo: false,
    }),
  );
}

const PICKERS = { photos: fromPhotos, camera: fromCamera, files: fromFiles };

/** Asks for files. An empty list when someone changed their mind. */
export const pickFrom = (source: Source): Promise<PickedFile[]> => PICKERS[source]();
