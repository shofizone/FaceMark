/**
 * Typed client for the FaceMark API.
 *
 * Demo-grade auth: the token lives in memory plus sessionStorage so a refresh does not
 * log you out. A real deployment uses httpOnly cookies — sessionStorage is readable by
 * any script on the page, which is fine for a local demo and not fine for a product.
 */

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
const TOKEN_KEY = 'facemark.accessToken';

export interface GalleryResponse {
  sectionId: string;
  galleryVersion: string;
  modelVersion: string;
  dim: number | null;
  dtype: string | null;
  modelVersionAvailable: boolean;
  students: { studentId: string; name: string; alwaysConfirm: boolean }[];
  templates: { id: string; studentId: string; vector: string; qualityScore: number | null }[];
}

export interface ThresholdResponse {
  modelVersion: string;
  tAccept: number;
  tReject: number;
  sinkScore: number;
  provisional: boolean;
  source: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function setToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const message =
      typeof body === 'object' && body !== null && 'message' in body
        ? String((body as { message: unknown }).message)
        : response.statusText;
    throw new ApiError(response.status, message);
  }

  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const api = {
  login: (email: string, password: string) =>
    request<{ accessToken: string; refreshToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  thresholds: (modelVersion: string) =>
    request<ThresholdResponse>(`/config/thresholds/${encodeURIComponent(modelVersion)}`),

  gallery: (sectionId: string, modelVersion: string) =>
    request<GalleryResponse>(
      `/sections/${sectionId}/gallery?modelVersion=${encodeURIComponent(modelVersion)}`,
    ),

  grantConsent: (studentId: string) =>
    request<{ id: string }>(`/students/${studentId}/consent`, { method: 'POST' }),

  createTemplate: (
    studentId: string,
    body: { vector: string; modelVersion: string; dim: number; dtype: string; qualityScore?: number },
  ) =>
    request<{ id: string }>(`/students/${studentId}/templates`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  openSession: (body: {
    sectionId: string;
    deviceId: string;
    captureMode: 'GROUP' | 'INDIVIDUAL' | 'FALLBACK_ONLY';
    clock: { deviceMonotonicMs: number; serverOffsetMs: number; offsetAgeMs: number };
  }) =>
    request<{ id: string; rosterSnapshot: string[]; clockSuspect: boolean }>('/sessions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  confirmSession: (
    sessionId: string,
    resolved: {
      recordId: string;
      studentId: string;
      status: 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';
      decisionSource:
        | 'AUTO_MATCH'
        | 'TEACHER_OVERRIDE'
        | 'TEACHER_CONFIRMED_ABSENT'
        | 'FALLBACK_MANUAL'
        | 'FALLBACK_QR';
      confidence?: number | null;
    }[],
  ) =>
    request<{ sessionId: string; present: number; absent: number }>(
      `/sessions/${sessionId}/confirm`,
      { method: 'POST', body: JSON.stringify({ resolved }) },
    ),
};

/** base64 → Float32Array, for gallery template vectors. */
export function decodeVector(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

/** Float32Array → base64, for upload. */
export function encodeVector(vector: Float32Array): string {
  const bytes = new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] as number);
  return btoa(binary);
}
