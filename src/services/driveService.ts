export interface DriveUploadResult {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  iconLink?: string;
}

let onTokenInvalidHandler: (() => void) | null = null;

export function setDriveTokenInvalidHandler(handler: (() => void) | null) {
  onTokenInvalidHandler = handler;
}

function handleDriveHttpError(status: number, context: string): never {
  if (status === 401) {
    if (onTokenInvalidHandler) onTokenInvalidHandler();
    throw new Error(`401: Phiên làm việc Google Drive đã hết hạn (${context}). Vui lòng kết nối lại Google Drive.`);
  }
  if (status === 403) {
    if (onTokenInvalidHandler) onTokenInvalidHandler();
    throw new Error(`403: Thiếu quyền truy cập Google Drive (${context}). Vui lòng cấp quyền lại cho ứng dụng.`);
  }
  throw new Error(`Lỗi Google Drive (${status}) khi ${context}.`);
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Find an existing folder by name (and optional parent) or create it in Google Drive.
 */
export async function createFolderIfMissing(
  accessToken: string,
  folderName: string,
  parentFolderId?: string
): Promise<string> {
  const safeName = escapeDriveQueryValue(folderName);
  let q = `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  if (parentFolderId) {
    q += ` and '${escapeDriveQueryValue(parentFolderId)}' in parents`;
  }

  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`;
  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!searchRes.ok) {
    handleDriveHttpError(searchRes.status, `tìm thư mục "${folderName}"`);
  }

  const searchData = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const metadata: Record<string, unknown> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentFolderId) {
    metadata.parents = [parentFolderId];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });

  if (!createRes.ok) {
    handleDriveHttpError(createRes.status, `tạo thư mục "${folderName}"`);
  }

  const created = (await createRes.json()) as { id: string };
  return created.id;
}

/**
 * Automatically create or locate `<rootFolderName>/<year>` (e.g., "Quản lý văn bản/2026").
 */
export async function getOrCreateYearFolder(
  accessToken: string,
  rootFolderName: string,
  year: number | string
): Promise<{ rootFolderId: string; yearFolderId: string }> {
  const rootFolderId = await createFolderIfMissing(accessToken, rootFolderName);
  const yearFolderId = await createFolderIfMissing(accessToken, String(year), rootFolderId);
  return { rootFolderId, yearFolderId };
}

/**
 * Upload a file to Google Drive via multipart FormData.
 */
export async function uploadFile(
  accessToken: string,
  file: File,
  parentFolderId?: string
): Promise<DriveUploadResult> {
  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
  };
  if (parentFolderId) {
    metadata.parents = [parentFolderId];
  }

  const formData = new FormData();
  formData.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  formData.append('file', file);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,iconLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: formData,
    }
  );

  if (!res.ok) {
    handleDriveHttpError(res.status, `tải lên tệp "${file.name}"`);
  }

  return (await res.json()) as DriveUploadResult;
}

/**
 * Delete a file from Google Drive. Ignores 404 (already deleted).
 */
export async function deleteFile(accessToken: string, fileId: string): Promise<void> {
  if (!fileId || fileId.startsWith('local_')) return;

  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 404) return;
  if (!res.ok) {
    handleDriveHttpError(res.status, 'xóa tệp đính kèm');
  }
}

export const driveService = {
  createFolderIfMissing,
  getOrCreateYearFolder,
  uploadFile,
  deleteFile,
  setDriveTokenInvalidHandler,
};
