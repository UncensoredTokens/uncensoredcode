import {
  MAX_MESSAGE_IMAGES,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_IMAGE_MIME_TYPES,
  type MessageImage,
} from "@uncensoredcode/protocol";

function isAllowedImageType(type: string): type is MessageImage["mimeType"] {
  return (MESSAGE_IMAGE_MIME_TYPES as readonly string[]).includes(type);
}

function newImageId(): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `img-${random}`;
}

function readImageFile(file: File): Promise<MessageImage> {
  return new Promise((resolve, reject) => {
    const mimeType = file.type;
    if (!isAllowedImageType(mimeType)) {
      reject(new Error(`${file.name || "Image"}: unsupported type. Use PNG, JPG, WebP, or GIF.`));
      return;
    }
    if (file.size <= 0) {
      reject(new Error(`${file.name || "Image"}: file is empty.`));
      return;
    }
    if (file.size > MAX_MESSAGE_IMAGE_BYTES) {
      reject(new Error(`${file.name || "Image"}: larger than 5 MB.`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`${file.name || "Image"}: couldn't read this file.`));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      const data = comma >= 0 ? result.slice(comma + 1) : "";
      if (!data) {
        reject(new Error(`${file.name || "Image"}: couldn't read this file.`));
        return;
      }
      resolve({
        id: newImageId(),
        name: (file.name || "image").slice(0, 200),
        mimeType,
        data,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

export async function readImageFiles(files: File[], existingCount: number): Promise<{ images: MessageImage[]; errors: string[] }> {
  const errors: string[] = [];
  const remaining = Math.max(0, MAX_MESSAGE_IMAGES - existingCount);
  if (files.length > remaining) errors.push(`You can attach up to ${MAX_MESSAGE_IMAGES} images per message.`);
  const images: MessageImage[] = [];
  for (const file of files.slice(0, remaining)) {
    try {
      images.push(await readImageFile(file));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { images, errors };
}
