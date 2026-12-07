import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, signInAnonymously, User, UserCredential } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  Firestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  addDoc,
  getDocs,
  query,
  where,
  limit,
  WithFieldValue,
  DocumentData,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const rawDbId = (firebaseConfig as any).firestoreDatabaseId;
const dbId = (rawDbId && rawDbId !== '(default)') ? rawDbId : undefined;

let dbInstance: Firestore;
try {
  dbInstance = dbId
    ? initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          ignoreUndefinedProperties: true,
        },
        dbId
      )
    : initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          ignoreUndefinedProperties: true,
        }
      );
} catch {
  dbInstance = dbId ? getFirestore(app, dbId) : getFirestore(app);
}

export const db = dbInstance;
export const auth = getAuth(app);

export const NO_EMAIL_DOMAIN = '@noemail.brickla.local';

export const isNoEmailAddress = (email?: string | null): boolean => {
  if (!email || !email.trim()) return true;
  return email.trim().toLowerCase().endsWith(NO_EMAIL_DOMAIN);
};

export const buildNoEmailAddress = (username: string): string => {
  const safeUser = username
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const rand = Math.random().toString(36).substring(2, 8);
  return `${safeUser || 'player'}.${Date.now()}.${rand}${NO_EMAIL_DOMAIN}`;
};

export const getActiveAuthUser = (): User | null => auth.currentUser;

export const ensureAnonymousAuth = async (): Promise<User> => {
  if (auth.currentUser) return auth.currentUser;
  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (err) {
    console.warn('[Auth] Anonymous sign-in attempt warning:', err);
    if (auth.currentUser) return auth.currentUser;
    throw err;
  }
};

export const getMobileIdToken = (): string | null => {
  try {
    return localStorage.getItem('mobile_id_token') || null;
  } catch {
    return null;
  }
};

export const firestoreUpdateDoc = async (
  collectionName: string,
  docId: string,
  data: WithFieldValue<DocumentData>
) => {
  return updateDoc(doc(db, collectionName, docId), data);
};

export const firestoreAddDoc = async (
  collectionName: string,
  data: WithFieldValue<DocumentData>
) => {
  return addDoc(collection(db, collectionName), data);
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const hexToBytes = (hex: string): Uint8Array => {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return out;
};

const derivePasswordKey = async (
  password: string,
  salt: Uint8Array
): Promise<CryptoKey> => {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};

export const encryptEmailWithPassword = async (
  email: string,
  password: string
): Promise<{ cipher: string; iv: string; salt: string }> => {
  const enc = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePasswordKey(password, salt);
  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    enc.encode(email.trim())
  );
  return {
    cipher: bytesToHex(new Uint8Array(encrypted)),
    iv: bytesToHex(iv),
    salt: bytesToHex(salt),
  };
};

export const decryptEmailWithPassword = async (
  payload: { cipher: string; iv: string; salt: string },
  password: string
): Promise<string> => {
  const salt = hexToBytes(payload.salt);
  const iv = hexToBytes(payload.iv);
  const cipherBytes = hexToBytes(payload.cipher);
  const key = await derivePasswordKey(password, salt);
  const decrypted = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    cipherBytes as unknown as BufferSource
  );
  return new TextDecoder().decode(decrypted).trim();
};

/**
 * Encrypts the user's email with their password (PBKDF2 + AES-GCM) and saves it to /auth_usernames/{uid}.
 * Plain-text email is NEVER stored in /auth_usernames/{uid}.
 */
export const syncEncryptedUsernameAuth = async (
  uid: string,
  email?: string | null,
  password?: string | null
) => {
  const cleanEmail = email?.trim();
  if (!uid || !cleanEmail || !password) return;
  try {
    const encrypted = await encryptEmailWithPassword(cleanEmail, password);
    await setDoc(doc(db, 'auth_usernames', uid), {
      uid,
      cipher: encrypted.cipher,
      iv: encrypted.iv,
      salt: encrypted.salt,
    });
  } catch (err) {
    console.warn('Failed to sync encrypted username auth:', err);
  }
};

/**
 * Resolves either a Username (displayName, case-insensitive) + Password or Email address
 * into the Firebase Auth email address by decrypting /auth_usernames/{uid} with the user's password.
 */
export const resolveLoginEmail = async (
  identifier: string,
  password?: string
): Promise<string> => {
  const clean = identifier.trim();
  if (!clean) {
    const err: any = new Error('Empty login identifier');
    err.code = 'auth/invalid-credential';
    throw err;
  }
  if (clean.includes('@')) {
    return clean;
  }

  const lowerClean = clean.toLowerCase();
  const matchedCandidates: { uid: string; exactCase: boolean; lastActive: number }[] = [];

  try {
    const q = query(collection(db, 'users'), where('displayNameLower', '==', lowerClean), limit(5));
    const allUsersSnap = await getDocs(q);
    for (const uDoc of allUsersSnap.docs) {
      const uData = uDoc.data() as any;
      const currentName = typeof uData?.displayName === 'string' ? uData.displayName.trim() : '';
      if (!currentName || currentName === '[Content deleted]' || currentName === '[Conteudo deletado]') {
        continue;
      }
      matchedCandidates.push({
        uid: uDoc.id,
        exactCase: currentName === clean,
        lastActive: typeof uData?.lastActive === 'number' ? uData.lastActive : 0,
      });
    }

    if (matchedCandidates.length === 0) {
      const fallbackQ = query(collection(db, 'users'), where('displayName', '==', clean), limit(5));
      const fallbackSnap = await getDocs(fallbackQ);
      for (const uDoc of fallbackSnap.docs) {
        const uData = uDoc.data() as any;
        matchedCandidates.push({
          uid: uDoc.id,
          exactCase: true,
          lastActive: typeof uData?.lastActive === 'number' ? uData.lastActive : 0,
        });
      }
    }

    // Sort so exact case match and most recently active account comes first
    matchedCandidates.sort((a, b) => {
      if (a.exactCase !== b.exactCase) return a.exactCase ? -1 : 1;
      return b.lastActive - a.lastActive;
    });

    let foundEncryptedRecord = false;

    for (const candidate of matchedCandidates) {
      const uidSnap = await getDoc(doc(db, 'auth_usernames', candidate.uid));
      if (!uidSnap.exists()) continue;

      const data = uidSnap.data() as any;
      if (
        typeof data?.cipher === 'string' &&
        typeof data?.iv === 'string' &&
        typeof data?.salt === 'string'
      ) {
        foundEncryptedRecord = true;
        if (!password) {
          const pwReqErr: any = new Error('Password required to decrypt username login');
          pwReqErr.code = 'auth/wrong-password';
          throw pwReqErr;
        }
        try {
          const decryptedEmail = await decryptEmailWithPassword(
            { cipher: data.cipher, iv: data.iv, salt: data.salt },
            password
          );
          if (decryptedEmail) {
            return decryptedEmail;
          }
        } catch {
          // Wrong password for this candidate; try next candidate if duplicate exists
        }
      }
    }

    if (foundEncryptedRecord) {
      const wrongPwErr: any = new Error('Invalid username or password');
      wrongPwErr.code = 'auth/wrong-password';
      throw wrongPwErr;
    }
  } catch (err: any) {
    if (err?.code === 'auth/wrong-password') {
      throw err;
    }
  }

  if (matchedCandidates.length > 0) {
    const unlinkedErr: any = new Error('Para habilitar login com o Username, Logue uma vez!');
    unlinkedErr.code = 'auth/username-not-linked';
    throw unlinkedErr;
  }

  const notFoundErr: any = new Error('Username not found');
  notFoundErr.code = 'auth/user-not-found';
  throw notFoundErr;
};

export const signInWithIdentifierAndPassword = async (
  identifier: string,
  password: string
): Promise<UserCredential> => {
  const resolved = await resolveLoginEmail(identifier, password);
  const candidates = resolved
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  let lastErr: any = null;
  for (const candidateEmail of candidates) {
    try {
      const cred = await signInWithEmailAndPassword(auth, candidateEmail, password);
      await syncEncryptedUsernameAuth(
        cred.user.uid,
        cred.user.email || candidateEmail,
        password
      );
      return cred;
    } catch (err: any) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Login failed');
};


