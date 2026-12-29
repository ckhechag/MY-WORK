export interface DriveUploadResult {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  iconLink?: string;
}

let onTokenInvalidHandler: (() => void) | null = null;
let driveTokenRefresher: (() => Promise<string | null>) | null = null;

export function setDriveTokenInvalidHandler(handler: (() => void) | null) {
  onTokenInvalidHandler = handler;
}

export function setDriveTokenRefresher(refresher: (() => Promise<string | null>) | null) {
  driveTokenRefresher = refresher;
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

async function fetchWithDriveRetry(
  url: string,
  accessToken: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}
): Promise<{ res: Response; activeToken: string }> {
  const doFetch = (token: string) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });

  let activeToken = accessToken;
  let res = await doFetch(activeToken);

  if (res.status === 401 && driveTokenRefresher) {
    try {
      const refreshedToken = await driveTokenRefresher();
      if (refreshedToken && refreshedToken !== activeToken) {
        activeToken = refreshedToken;
        res = await doFetch(activeToken);
      }
    } catch {
      // Keep original 401 response for standard error handling
    }
  }

  return { res, activeToken };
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
  const { res: searchRes, activeToken } = await fetchWithDriveRetry(searchUrl, accessToken);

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

  const { res: createRes } = await fetchWithDriveRetry(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    activeToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    }
  );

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

  const { res } = await fetchWithDriveRetry(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,iconLink',
    accessToken,
    {
      method: 'POST',
      body: formData,
    }
  );

  if (!res.ok) {
    handleDriveHttpError(res.status, `tải lên tệp "${file.name}"`);
  }

  const data = (await res.json()) as DriveUploadResult;
  if (!data.webViewLink && data.id) {
    data.webViewLink = `https://drive.google.com/file/d/${encodeURIComponent(data.id)}/view`;
  }
  return data;
}

/**
 * Delete a file from Google Drive. Ignores 404 (already deleted).
 */
export async function deleteFile(accessToken: string, fileId: string): Promise<void> {
  if (!fileId || fileId.startsWith('local_')) return;

  const { res } = await fetchWithDriveRetry(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'DELETE',
    }
  );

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
  setDriveTokenRefresher,
};
