import React, { useEffect, useRef, useState } from 'react';
import {
  addMonthlyPhoto,
  deleteMonthlyPhoto,
  fetchMonthlyPhotos,
  MAX_PHOTOS_PER_MONTH,
  MonthlyPhoto,
  updateMonthlyPhotoCaption
} from '../services/monthlyPhotosService';
import { compressImageToDataUrl } from '../utils/imageCompressor';

interface MonthlyPhotosSectionProps {
  monthKey: string;
  monthDisplay: string;
  photosCache: Record<string, MonthlyPhoto[]>;
  loadedMonthsRef: React.MutableRefObject<Set<string>>;
  onUpdateMonthPhotos: (
    monthKey: string,
    updater: MonthlyPhoto[] | ((prev: MonthlyPhoto[]) => MonthlyPhoto[])
  ) => void;
}

const formatFirebasePhotoError = (err: any, fallback: string): string => {
  const code = err?.code || '';
  const msg = err?.message || '';
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return 'Firestore の権限エラーにより写真へアクセスできません。Firestore セキュリティルールに monthlyPhotos サブコレクションの許可を追加してください。';
  }
  return msg ? `${fallback} (${msg})` : fallback;
};

export const MonthlyPhotosSection: React.FC<MonthlyPhotosSectionProps> = ({
  monthKey,
  monthDisplay,
  photosCache,
  loadedMonthsRef,
  onUpdateMonthPhotos
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  // Lightbox state
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');
  const [isSavingCaption, setIsSavingCaption] = useState(false);
  const [captionSavedNotice, setCaptionSavedNotice] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const photos = photosCache[monthKey] || [];
  const isAtLimit = photos.length >= MAX_PHOTOS_PER_MONTH;
  const isUploading = uploadProgress !== null;

  const loadMonthPhotos = async (targetMonth: string, force = false) => {
    if (!force && loadedMonthsRef.current.has(targetMonth)) {
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const fetched = await fetchMonthlyPhotos(targetMonth);
      loadedMonthsRef.current.add(targetMonth);
      onUpdateMonthPhotos(targetMonth, fetched);
    } catch (err) {
      console.error('Failed to fetch monthly photos:', err);
      setErrorMsg(formatFirebasePhotoError(err, '写真の読み込みに失敗しました'));
    } finally {
      setIsLoading(false);
    }
  };

  // KPI画面で表示中の月が変わったときのみオンデマンド取得
  useEffect(() => {
    setSelectedPhotoId(null);
    setUploadNotice(null);
    setErrorMsg(null);
    loadMonthPhotos(monthKey, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  const selectedIndex = selectedPhotoId
    ? photos.findIndex((p) => p.id === selectedPhotoId)
    : -1;
  const selectedPhoto = selectedIndex >= 0 ? photos[selectedIndex] : null;

  useEffect(() => {
    if (selectedPhoto) {
      setCaptionDraft(selectedPhoto.caption || '');
      setCaptionSavedNotice(false);
    }
  }, [selectedPhoto?.id]);

  const triggerFilePicker = () => {
    if (isAtLimit || isUploading) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const allFiles = Array.from(fileList);
    // 同じファイルを再選択できるようリセット
    e.target.value = '';

    const remainingSlots = Math.max(0, MAX_PHOTOS_PER_MONTH - photos.length);
    if (remainingSlots === 0) {
      setUploadNotice(`月の上限（${MAX_PHOTOS_PER_MONTH}枚）に達しています。`);
      return;
    }

    let filesToProcess = allFiles;
    if (allFiles.length > remainingSlots) {
      filesToProcess = allFiles.slice(0, remainingSlots);
      setUploadNotice(
        `上限（${MAX_PHOTOS_PER_MONTH}枚）を超えるため、先頭 ${remainingSlots} 枚のみ追加します。`
      );
    } else {
      setUploadNotice(null);
    }

    setErrorMsg(null);
    const failedFiles: string[] = [];

    for (let i = 0; i < filesToProcess.length; i++) {
      const file = filesToProcess[i];
      setUploadProgress({ current: i + 1, total: filesToProcess.length });
      try {
        const compressedDataUrl = await compressImageToDataUrl(file);
        const savedPhoto = await addMonthlyPhoto(monthKey, compressedDataUrl, '');
        loadedMonthsRef.current.add(monthKey);
        onUpdateMonthPhotos(monthKey, (prev) =>
          [...prev, savedPhoto].sort((a, b) => a.createdAt - b.createdAt)
        );
      } catch (err: any) {
        console.error(`Failed to upload photo ${file.name}:`, err);
        failedFiles.push(`${file.name}: ${formatFirebasePhotoError(err, 'アップロード失敗')}`);
      }
    }

    setUploadProgress(null);
    if (failedFiles.length > 0) {
      setErrorMsg(failedFiles.join(' / '));
    }
  };

  const handleSaveCaption = async (targetPhoto?: MonthlyPhoto | null, silent = false) => {
    const photo = targetPhoto || selectedPhoto;
    if (!photo) return;
    const trimmed = captionDraft.trim();
    if (trimmed === (photo.caption || '').trim()) {
      if (!silent) {
        setCaptionSavedNotice(true);
        setTimeout(() => setCaptionSavedNotice(false), 1500);
      }
      return;
    }
    setIsSavingCaption(true);
    try {
      await updateMonthlyPhotoCaption(photo.id, trimmed);
      onUpdateMonthPhotos(monthKey, (prev) =>
        prev.map((p) => (p.id === photo.id ? { ...p, caption: trimmed } : p))
      );
      if (!silent) {
        setCaptionSavedNotice(true);
        setTimeout(() => setCaptionSavedNotice(false), 1500);
      }
    } catch (err) {
      console.error('Failed to update caption:', err);
      setErrorMsg(formatFirebasePhotoError(err, 'キャプションの保存に失敗しました'));
    } finally {
      setIsSavingCaption(false);
    }
  };

  const handleCloseLightbox = async () => {
    if (selectedPhoto && captionDraft.trim() !== (selectedPhoto.caption || '').trim()) {
      await handleSaveCaption(selectedPhoto, true);
    }
    setSelectedPhotoId(null);
  };

  const handleNavigateLightbox = async (delta: number) => {
    if (!selectedPhoto || photos.length <= 1) return;
    if (captionDraft.trim() !== (selectedPhoto.caption || '').trim()) {
      await handleSaveCaption(selectedPhoto, true);
    }
    const nextIdx = (selectedIndex + delta + photos.length) % photos.length;
    setSelectedPhotoId(photos[nextIdx].id);
  };

  const handleDeleteSelectedPhoto = async () => {
    if (!selectedPhoto || isDeleting) return;
    if (!window.confirm('この写真を削除しますか？（元に戻せません）')) return;

    setIsDeleting(true);
    const deletingId = selectedPhoto.id;
    const currentIdx = selectedIndex;
    try {
      await deleteMonthlyPhoto(deletingId);
      const remaining = photos.filter((p) => p.id !== deletingId);
      onUpdateMonthPhotos(monthKey, remaining);
      if (remaining.length === 0) {
        setSelectedPhotoId(null);
      } else {
        const nextIdx = Math.min(currentIdx, remaining.length - 1);
        setSelectedPhotoId(remaining[nextIdx].id);
      }
    } catch (err) {
      console.error('Failed to delete photo:', err);
      setErrorMsg(formatFirebasePhotoError(err, '写真の削除に失敗しました'));
    } finally {
      setIsDeleting(false);
    }
  };

  const countDisplay = `${String(photos.length).padStart(2, '0')} / ${MAX_PHOTOS_PER_MONTH}`;

  return (
    <div className="table-container kpi-photos-card">
      <div className="table-header category-header-single kpi-section-header">
        <div className="kpi-section-header-left">
          <span className="kpi-section-title">MONTHLY PHOTOS</span>
          <span className="kpi-photos-counter">{countDisplay}</span>
        </div>
        <button
          type="button"
          className="kpi-photos-add-btn"
          onClick={triggerFilePicker}
          disabled={isAtLimit || isUploading}
          title={
            isAtLimit
              ? `1ヶ月の登録上限（${MAX_PHOTOS_PER_MONTH}枚）に達しています`
              : '写真を追加（複数選択可）'
          }
        >
          + ADD
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      <div className="kpi-photos-body">
        {uploadProgress && (
          <div className="kpi-photos-progress-bar">
            <span className="kpi-photos-progress-dot">●</span>
            <span>
              COMPRESSING &amp; UPLOADING {uploadProgress.current}/{uploadProgress.total}...
            </span>
          </div>
        )}

        {uploadNotice && (
          <div className="kpi-photos-notice">{uploadNotice}</div>
        )}

        {errorMsg && (
          <div className="kpi-photos-error">
            <span>⚠️ {errorMsg}</span>
            <button
              type="button"
              className="kpi-photos-retry-btn"
              onClick={() => loadMonthPhotos(monthKey, true)}
            >
              再試行
            </button>
          </div>
        )}

        {isLoading && photos.length === 0 ? (
          <div className="kpi-photos-loading">
            <span>LOADING PHOTOS...</span>
          </div>
        ) : photos.length === 0 ? (
          <button
            type="button"
            className="kpi-photos-empty"
            onClick={triggerFilePicker}
            disabled={isUploading}
          >
            <span className="kpi-photos-empty-icon">📷</span>
            <span className="kpi-photos-empty-title">
              {monthDisplay}の写真をまだ登録していません
            </span>
            <span className="kpi-photos-empty-sub">
              タップして厳選フォトを追加（最大{MAX_PHOTOS_PER_MONTH}枚・自動圧縮）
            </span>
          </button>
        ) : (
          <div className="kpi-photos-grid">
            {photos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                className="kpi-photo-tile"
                onClick={() => setSelectedPhotoId(photo.id)}
                title={photo.caption || 'タップして拡大'}
              >
                <img
                  src={photo.imageData}
                  alt={photo.caption || `${monthDisplay} photo`}
                  className="kpi-photo-thumb"
                  loading="lazy"
                />
                {photo.caption && photo.caption.trim().length > 0 && (
                  <span className="kpi-photo-caption-dot" title={photo.caption}>
                    T
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Lightbox 拡大モーダル */}
      {selectedPhoto && (
        <div className="modal-overlay kpi-photo-lightbox-overlay" onClick={handleCloseLightbox}>
          <div
            className="modal-content kpi-photo-lightbox-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="kpi-photo-lightbox-header">
              <span className="kpi-photo-lightbox-counter">
                PHOTO {String(selectedIndex + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                className="kpi-photo-lightbox-close"
                onClick={handleCloseLightbox}
                title="閉じる"
                aria-label="閉じる"
              >
                ✕
              </button>
            </div>

            <div className="kpi-photo-lightbox-stage">
              {photos.length > 1 && (
                <button
                  type="button"
                  className="kpi-photo-lightbox-nav prev"
                  onClick={() => handleNavigateLightbox(-1)}
                  title="前の写真"
                  aria-label="前の写真"
                >
                  ◀
                </button>
              )}

              <img
                src={selectedPhoto.imageData}
                alt={selectedPhoto.caption || `${monthDisplay} photo`}
                className="kpi-photo-lightbox-img"
              />

              {photos.length > 1 && (
                <button
                  type="button"
                  className="kpi-photo-lightbox-nav next"
                  onClick={() => handleNavigateLightbox(1)}
                  title="次の写真"
                  aria-label="次の写真"
                >
                  ▶
                </button>
              )}
            </div>

            <div className="kpi-photo-lightbox-caption-box">
              <label className="kpi-photo-lightbox-caption-label">CAPTION / 一言メモ</label>
              <div className="kpi-photo-lightbox-caption-row">
                <input
                  type="text"
                  className="kpi-photo-lightbox-caption-input"
                  placeholder="この写真の一言キャプション..."
                  value={captionDraft}
                  onChange={(e) => setCaptionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCaption();
                    }
                  }}
                />
                <button
                  type="button"
                  className="kpi-photo-lightbox-save-btn"
                  onClick={() => handleSaveCaption()}
                  disabled={isSavingCaption}
                >
                  {isSavingCaption ? '...' : captionSavedNotice ? '✓ SAVED' : '保存'}
                </button>
              </div>
            </div>

            <div className="kpi-photo-lightbox-footer">
              <button
                type="button"
                className="kpi-photo-lightbox-delete-btn"
                onClick={handleDeleteSelectedPhoto}
                disabled={isDeleting}
              >
                {isDeleting ? 'DELETING...' : '🗑 削除'}
              </button>
              <button
                type="button"
                className="kpi-photo-lightbox-done-btn"
                onClick={handleCloseLightbox}
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
