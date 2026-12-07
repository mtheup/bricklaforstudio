import { checkImageSafety } from "./nsfwService";
import appConfig from "../config/appConfig";

const CLOUDINARY_PRESET = "publico";

/**
 * Uploads a file to Cloudinary after verifying safety via NSFWJS for images.
 */
export async function uploadToCloudinary(
  file: File, 
  resourceType: "image" | "raw" | "auto" | "video" = "auto",
  skipModeration = false
): Promise<string> {
  const isImage = (resourceType === "image" ||
    (file.type && file.type.startsWith("image/")) ||
    /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name)) &&
    resourceType !== "video" &&
    resourceType !== "raw";

  // Run image moderation only for image files when moderation is not skipped
  if (isImage && !skipModeration) {
    const safety = await checkImageSafety(file);
    if (!safety.isSafe) {
      throw new Error(safety.reason || "A imagem foi rejeitada pelo filtro de moderação.");
    }
  }

  // Cloudinary treats audio files (mp3, wav, ogg, m4a) under the 'video' or 'auto' endpoint
  let targetEndpoint: string = resourceType;
  if (targetEndpoint === "auto") {
    if (isImage) {
      targetEndpoint = "image";
    } else if (file.type?.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(file.name)) {
      targetEndpoint = "video";
    } else if (/\.(glb|gltf|obj|fbx|zip|bin)$/i.test(file.name)) {
      targetEndpoint = "raw";
    } else {
      targetEndpoint = "auto";
    }
  }

  const url = `${appConfig.apis.cloudinaryUploadUrl}/${targetEndpoint}/upload`;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", CLOUDINARY_PRESET);

  const response = await fetch(url, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || "Failed to upload to Cloudinary");
  }

  const data = await response.json();
  return data.secure_url;
}

