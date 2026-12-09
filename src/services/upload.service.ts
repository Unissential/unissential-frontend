import { FILE_UPLOAD, ERROR_MESSAGES } from '@/config/constants';
import { apiCall } from '@/services/api/client';

export interface UploadResponse {
  id: string;
  url: string;
  key: string;
  size: number;
  width: number;
  height: number;
  contentType: string;
}

export type UploadPurpose = 'avatar' | 'listing' | 'marketplace';

const validateFile = (file: File): void => {
  if (file.size === 0) throw new Error('The selected file is empty');
  if (file.size > FILE_UPLOAD.MAX_FILE_SIZE) {
    throw new Error(ERROR_MESSAGES.FILE_TOO_LARGE);
  }
  if (
    !FILE_UPLOAD.ALLOWED_TYPES.includes(file.type as (typeof FILE_UPLOAD.ALLOWED_TYPES)[number])
  ) {
    throw new Error(ERROR_MESSAGES.FILE_TYPE_INVALID);
  }
};

export const uploadService = {
  async uploadFile(file: File, purpose: UploadPurpose = 'avatar'): Promise<UploadResponse> {
    validateFile(file);
    const formData = new FormData();
    formData.append('file', file);
    const result = await apiCall<UploadResponse>(`/uploads/${purpose}`, {
      method: 'POST',
      body: formData,
    });
    if (!result.success || !result.data) {
      throw new Error(result.error || 'Image upload failed');
    }
    return { ...result.data, key: result.data.id };
  },

  async uploadFiles(files: File[], purpose: UploadPurpose): Promise<UploadResponse[]> {
    if (files.length > FILE_UPLOAD.MAX_FILES) {
      throw new Error(`Maximum ${FILE_UPLOAD.MAX_FILES} files allowed`);
    }

    const uploaded: UploadResponse[] = [];
    try {
      for (const file of files) uploaded.push(await uploadService.uploadFile(file, purpose));
      return uploaded;
    } catch (error) {
      const cleanupResults = await Promise.allSettled(
        uploaded.map((image) => uploadService.deleteFile(image.id))
      );
      if (cleanupResults.some((result) => result.status === 'rejected')) {
        throw new Error('Upload failed and some temporary images could not be removed');
      }
      throw error;
    }
  },

  async deleteFile(id: string): Promise<void> {
    const result = await apiCall<void>(`/uploads/images/${id}`, { method: 'DELETE' });
    if (!result.success && result.status !== 404) {
      throw new Error(result.error || 'Failed to remove uploaded image');
    }
  },
};

export default uploadService;
