import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  updateDoc,
  where
} from 'firebase/firestore';
import { db } from '../firebase';

export const MAX_PHOTOS_PER_MONTH = 12;

export interface MonthlyPhoto {
  id: string;
  monthKey: string;   // "YYYY-MM"
  imageData: string;  // 圧縮済み Data URL (data:image/webp;base64,... or jpeg)
  caption: string;    // 一言キャプション（初期値 ""）
  createdAt: number;  // Date.now()
}

const getPhotosCollection = () => {
  if (!db) {
    throw new Error('Firestore が初期化されていません。環境設定を確認してください。');
  }
  return collection(db, 'appData', 'sharedState', 'monthlyPhotos');
};

/**
 * 指定月の写真を Firestore サブコレクションから取得し、createdAt 昇順で返す。
 * 複合インデックスを不要にするため、Firestore クエリは where('monthKey', '==', monthKey) のみとする。
 */
export const fetchMonthlyPhotos = async (monthKey: string): Promise<MonthlyPhoto[]> => {
  const colRef = getPhotosCollection();
  const q = query(colRef, where('monthKey', '==', monthKey));
  const snapshot = await getDocs(q);

  const photos: MonthlyPhoto[] = snapshot.docs.map((docSnap) => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
      monthKey: String(data.monthKey || monthKey),
      imageData: String(data.imageData || ''),
      caption: typeof data.caption === 'string' ? data.caption : '',
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0
    };
  });

  return photos.sort((a, b) => a.createdAt - b.createdAt);
};

/**
 * 圧縮済み Data URL を 1枚＝1ドキュメントとして monthlyPhotos サブコレクションへ追加する。
 */
export const addMonthlyPhoto = async (
  monthKey: string,
  imageData: string,
  caption = ''
): Promise<MonthlyPhoto> => {
  if (!imageData || imageData.length > 450_000) {
    throw new Error('画像データサイズが許容上限を超えています。');
  }
  const colRef = getPhotosCollection();
  const createdAt = Date.now();
  const payload = {
    monthKey,
    imageData,
    caption: caption.trim(),
    createdAt
  };
  const docRef = await addDoc(colRef, payload);
  return {
    id: docRef.id,
    ...payload
  };
};

/**
 * 写真のキャプションを更新する。
 */
export const updateMonthlyPhotoCaption = async (
  photoId: string,
  caption: string
): Promise<void> => {
  if (!db) {
    throw new Error('Firestore が初期化されていません。');
  }
  const photoRef = doc(db, 'appData', 'sharedState', 'monthlyPhotos', photoId);
  await updateDoc(photoRef, { caption });
};

/**
 * 写真ドキュメントを Firestore から削除する。
 */
export const deleteMonthlyPhoto = async (photoId: string): Promise<void> => {
  if (!db) {
    throw new Error('Firestore が初期化されていません。');
  }
  const photoRef = doc(db, 'appData', 'sharedState', 'monthlyPhotos', photoId);
  await deleteDoc(photoRef);
};
