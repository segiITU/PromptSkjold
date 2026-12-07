export type GroupName =
  | 'Identity'
  | 'Contact'
  | 'Financial'
  | 'Company'
  | 'Network'
  | 'Location'
  | 'Password'
  | 'Organization'
  | 'Low-signal';

/** Entity types matching the Rust WASM module's EntityType enum. */
export type EntityType =
  | 'PERSON'
  | 'EMAIL'
  | 'PHONE'
  | 'CREDIT_CARD'
  | 'SSN'
  | 'CPR'
  | 'CVR'
  | 'IBAN'
  | 'IP_ADDRESS'
  | 'LOCATION'
  | 'ORGANIZATION'
  | 'ADDRESS'
  | 'URL'
  | 'USERNAME'
  | 'PASSWORD'
  | 'BANK_ACCOUNT'
  | 'DATE'
  | 'ID_DOCUMENT'
  | 'BIRTH_DATE'
  | 'JOB_TITLE'
  | 'FINANCIAL_INFO'
  | 'MISC';

export const ENTITY_TYPES: readonly EntityType[] = [
  'PERSON',
  'EMAIL',
  'PHONE',
  'CREDIT_CARD',
  'SSN',
  'CPR',
  'CVR',
  'IBAN',
  'IP_ADDRESS',
  'LOCATION',
  'ORGANIZATION',
  'ADDRESS',
  'URL',
  'USERNAME',
  'PASSWORD',
  'BANK_ACCOUNT',
  'DATE',
  'ID_DOCUMENT',
  'BIRTH_DATE',
  'JOB_TITLE',
  'FINANCIAL_INFO',
  'MISC',
];

/** Detection source — which pipeline stage produced this span. */
export type DetectionSource = 'regex' | 'ner' | 'manual';

/** A detected PII span returned from the WASM module. */
export interface PiiSpan {
  start: number;
  end: number;
  entity_type: EntityType;
  score: number;
  text: string;
  source: DetectionSource;
  /** Set by the pipeline when skipCodeBlocks is true and the span's start lies inside a code region. */
  inCodeBlock?: boolean;
  /** For NER-sourced spans: the raw model label before it was mapped to entity_type. Debug aid only. */
  nerRawLabel?: string;
}

/** Pipeline configuration sent to the WASM module. */
export interface PipelineConfig {
  min_confidence: number;
  context_boost: number;
  context_window: number;
  ner_enabled: boolean;
  /** Look for Danish CVR numbers (the user switch, off by default). */
  cvr_enabled?: boolean;
}

export type NerProviderMode = 'off' | 'fixture' | 'transformers';
export type NerModelKey = 'ai4privacy' | 'bardsai' | 'bardsai-mini' | 'hikmaai';
export type NerRuntimeState = 'idle' | 'unavailable' | 'loading' | 'ready' | 'failed';
// 'cpu' only occurs in the Node benchmark harness (onnxruntime-node has no
// wasm EP); the extension itself runs 'wasm' or 'webgpu'.
export type NerInferenceDevice = 'wasm' | 'webgpu' | 'cpu';
/**
 * User-selectable ONNX artifact for the WebGPU device path. q4f16 is the only
 * packaged runtime artifact and is also used by the WASM fallback.
 */
export type NerWebGpuDtype = 'q4f16';
export type BrowserMemoryTier = 'critical' | 'warning' | 'ok' | 'unknown';
export type WebGpuAvailability = 'available' | 'unavailable' | 'unknown';
export type LocalAiProtectionState =
  | 'enabled'
  | 'off-user-choice'
  | 'off-low-memory-auto'
  | 'off-load-failure'
  | 'enabled-low-memory-override';

/**
 * How much of a large text the language model actually read. Pattern rules
 * always cover every character; this only describes the model pass.
 */
export interface NerCoverage {
  /** 'partial' when part of the text was not read by the model. */
  mode: 'full' | 'partial';
  totalChunks: number;
  scannedChunks: number;
  /** Legacy counter; capitalization alone no longer excludes any chunk. */
  skippedNonProse: number;
  /** True when the time budget ran out before all planned chunks were read. */
  budgetExhausted: boolean;
  reason?: 'time-budget' | 'model-unavailable';
}

export interface NerTimingInfo {
  totalMs: number;
  coverage?: NerCoverage;
  loadMs?: number;
  inferenceMs?: number;
  chunkCount?: number;
  textBytes?: number;
  wasCold?: boolean;
  /** Splitting the text into model-sized chunks (tokenizing the whole text). */
  planMs?: number;
  /** Tokenizing each chunk and placing its tokens on the text. */
  alignMs?: number;
  /** The model runs (Transformers.js pipeline calls, including its own tokenizing). */
  modelMs?: number;
  /** Turning the model's token labels into spans. */
  convertMs?: number;
}

/** Where a detection's time went (ms), for the file-check benchmark and debug logs. */
export interface DetectionStageTimings {
  prepareMs: number;
  nerMs: number;
  patternsMs: number;
  postFilterMs: number;
  restoreMs: number;
  /** The result of an identical check a moment ago was reused. */
  cached?: boolean;
  ner?: Pick<NerTimingInfo, 'planMs' | 'alignMs' | 'modelMs' | 'convertMs' | 'chunkCount'>;
}

export interface NerStatus {
  mode: NerProviderMode;
  state: NerRuntimeState;
  model?: NerModelKey;
  modelLabel?: string;
  device?: NerInferenceDevice;
  message?: string;
  timings?: NerTimingInfo;
}

export interface DetectionOptions extends Partial<PipelineConfig> {
  ner_provider?: NerProviderMode;
  ner_model?: NerModelKey;
  /** WebGPU precision preference — ignored on the wasm fallback path. */
  ner_webgpu_dtype?: NerWebGpuDtype;
}

/** Feedback entry logged when a user corrects a detection. */
export interface FeedbackEntry {
  detectedType: EntityType | null;
  correctedType: EntityType | 'NOT_PII';
  timestamp: number;
}

// --- Chrome runtime message types ---

export interface DetectPiiRequest {
  type: 'DETECT_PII';
  payload: {
    text: string;
    requestId: string;
    config?: DetectionOptions;
    /** The text of an attached file: the model gets the longer file time limit, and progress is reported to the tab. */
    file?: boolean;
  };
}

/** How far the model has got with a file check; the offscreen document sends it, the service worker relays it to the tab. */
export interface DetectionProgressMessage {
  type: 'DETECTION_PROGRESS';
  payload: {
    requestId: string;
    /** Parts of the text the model has read so far. */
    scanned: number;
    total: number;
  };
}

export interface CancelDetectionRequest {
  type: 'CANCEL_DETECTION';
  payload: {
    requestId: string;
  };
}

export interface DetectionCanceledResponse {
  type: 'DETECTION_CANCELED';
  payload: {
    requestId: string;
  };
}

/** Failure is never a successful scan with zero findings. */
export interface DetectionFailedResponse {
  type: 'DETECTION_FAILED';
  payload: { requestId: string; message: string };
}

export interface PiiResultResponse {
  type: 'PII_RESULT';
  payload: {
    requestId: string;
    spans: PiiSpan[];
    timings?: {
      totalMs: number;
      nerMs?: number;
      nerCoverage?: NerCoverage;
      stages?: DetectionStageTimings;
    };
  };
}

export interface GetNerStatusRequest {
  type: 'GET_NER_STATUS';
  payload?: {
    config?: DetectionOptions;
  };
}

export interface NerStatusResponse {
  type: 'NER_STATUS';
  payload: NerStatus;
}

/**
 * Lightweight liveness probe used by the service worker to confirm that
 * the offscreen document's `onMessage` listener has attached after
 * `chrome.offscreen.createDocument` resolved (the document's JS loads
 * asynchronously, so a freshly created document can briefly throw
 * "Receiving end does not exist" on forwarded messages).
 */
export interface OffscreenPingRequest {
  type: 'OFFSCREEN_PING';
}

export interface OffscreenPongResponse {
  type: 'OFFSCREEN_PONG';
}

/**
 * Pushed from the offscreen document whenever the in-memory NER status
 * transitions (idle → loading → ready/unavailable). Popup / options pages
 * subscribe to keep their pills in sync without polling.
 */
export interface NerStatusChangedBroadcast {
  type: 'NER_STATUS_CHANGED';
  payload: NerStatus;
}

export interface LogFeedbackRequest {
  type: 'LOG_FEEDBACK';
  payload: FeedbackEntry;
}

export interface SettingsUpdatedMessage {
  type: 'SETTINGS_UPDATED';
  payload: Settings;
}

export interface OpenOptionsPageRequest {
  type: 'OPEN_OPTIONS_PAGE';
  payload: { url: string };
}

export interface SystemCompatibilityStatus {
  schemaVersion: number;
  policyVersion: number;
  checkedAt: number;
  browserMemoryGb?: number;
  webGpu: WebGpuAvailability;
  tier: BrowserMemoryTier;
  recommendation: 'auto-disable-local-ai' | 'warn' | 'none';
  notes: string[];
  localAiState: LocalAiProtectionState;
  runtimeState: NerRuntimeState | 'unknown' | 'not-loaded';
  criticalModal: 'none' | 'pending' | 'dismissed';
  loadFailure?: { message: string; at: number };
}

export interface GetSystemCompatibilityStatusRequest {
  type: 'GET_SYSTEM_COMPATIBILITY_STATUS';
}

export interface SystemCompatibilityStatusResponse {
  type: 'SYSTEM_COMPATIBILITY_STATUS';
  payload: SystemCompatibilityStatus;
}

export interface SetLocalAiDetectionRequest {
  type: 'SET_LOCAL_AI_DETECTION';
  payload: { enabled: boolean };
}

export interface WarmUpLocalAiRequest {
  type: 'WARM_UP_LOCAL_AI';
  payload?: {
    config?: DetectionOptions;
  };
}

export interface SupportedPageActivityRequest {
  type: 'SUPPORTED_PAGE_ACTIVITY';
  payload: {
    visible: boolean;
  };
}

export interface DismissCriticalLocalAiModalRequest {
  type: 'DISMISS_CRITICAL_LOCAL_AI_MODAL';
}

export interface CollectSystemSignalsRequest {
  type: 'COLLECT_SYSTEM_SIGNALS';
}

export interface ReRunSystemCheckRequest {
  type: 'RE_RUN_SYSTEM_CHECK';
}

export interface ReRunSystemCheckResponse {
  type: 'SYSTEM_COMPATIBILITY_STATUS';
  payload: SystemCompatibilityStatus;
  /**
   * True when the freshly-collected status recommends auto-disabling Local AI
   * and Local AI is currently enabled (not already off, not via override). The
   * caller must obtain user confirmation and then send
   * APPLY_CRITICAL_RECOMMENDATION before the recommendation takes effect.
   */
  pendingCriticalRecommendation: boolean;
}

export interface ApplyCriticalRecommendationRequest {
  type: 'APPLY_CRITICAL_RECOMMENDATION';
  payload: { accepted: boolean };
}

export interface SystemSignalsResponse {
  type: 'SYSTEM_SIGNALS';
  payload: {
    browserMemoryGb?: number;
    webGpu: WebGpuAvailability;
  };
  error?: string;
}

export interface AllowlistEntry {
  pattern: string;
  scope: 'any';
  addedAt: number;
  source: 'manual' | 'detection';
}

export interface BlocklistEntry {
  pattern: string;
  /** 'any' means inject as MISC; a concrete EntityType forces that category. */
  scope: EntityType | 'any';
  addedAt: number;
  source: 'manual' | 'detection';
}

/**
 * Visual theme applied to extension UI surfaces (popup, options page,
 * Shadow DOM components on host pages). `dark` matches the default
 * deep-blue gradient palette; `light` is a minimal, low-contrast white
 * scheme that fits better on light hosts.
 */
export type ThemeSetting = 'dark' | 'light';

export type CancelDetectionBehavior = 'ask' | 'paste-original' | 'drop';

export type ProtectionMode = 'anonymize' | 'block';
export type LocalAiUnloadTimeoutMs = 60_000 | 300_000 | 600_000 | 1_800_000 | null;

export interface Settings {
  enabled: boolean;
  debug: boolean;
  minConfidence: number;
  sensitivityMode: 'global' | 'individual';
  groupThresholds: Partial<Record<GroupName, number>>;
  contextBoost: number;
  contextWindow: number;
  curatedUrls: string[];
  allowlist: AllowlistEntry[];
  blocklist: BlocklistEntry[];
  nerProvider: NerProviderMode;
  nerModel: NerModelKey;
  /** ONNX artifact used when Local AI runs on WebGPU. The wasm fallback
   *  uses the model's low-memory CPU artifact, so this only matters on capable GPUs. */
  nerWebGpuDtype: NerWebGpuDtype;
  groupsEnabled: Record<GroupName, boolean>;
  /** Which category defaults `groupsEnabled` was saved under (see GROUP_DEFAULTS_VERSION). */
  groupDefaultsVersion: number;
  /** Master switch for the cross-session identity vault. When false the
   *  legacy per-conversation anonymisation behaviour is used. */
  identityVaultEnabled: boolean;
  /** UI colour scheme. `dark` is the default dramatic palette; `light`
   *  is a minimal white surface for users who prefer a quiet UI. */
  theme: ThemeSetting;
  /** Fine-grained switch for the clipboard de-anonymization toast. */
  clipboardInterceptEnabled: boolean;
  /** Show "Vis originaler / Skjul originaler" on chatbot replies that hold stand-ins. Off unless the user turns it on. */
  revealOriginalsEnabled: boolean;
  /** After reviewing a typed message, send it right away. Off: the reviewed text is left in the box for the user to send. */
  sendAfterReview: boolean;
  /** When true, skip PII detection inside fenced code blocks / preformatted regions. */
  skipCodeBlocks: boolean;
  /** What to do after the user explicitly cancels a running paste scan. */
  cancelDetectionBehavior: CancelDetectionBehavior;
  /** How long the Local AI runtime may remain loaded after relevant activity. Null keeps it for the browser session. */
  localAiUnloadTimeoutMs: LocalAiUnloadTimeoutMs;
  /** Keep an already-loaded Local AI runtime resident while the user is active on a foreground supported page. */
  keepLocalAiLoadedWhileActive: boolean;
  /** Proactively load Local AI when the user is active on a foreground supported page. */
  autoWarmLocalAiOnActiveSupportedPage: boolean;
  /** Read text in attached images, scanned PDFs and documents with the packaged local OCR. On by default. */
  imageCheckEnabled: boolean;
  /** Read Excel (.xlsx) and PowerPoint (.pptx) files for personal data. Off by default: large files can be slow to check. */
  officeCheckEnabled: boolean;
  /**
   * What a finding leads to: 'anonymize' offers the review with replacement (default); 'block' holds the
   * paste, the message or the file and only shows what was found.
   */
  protectionMode: ProtectionMode;
}

/**
 * Asks a supported page how its protection is currently doing. Answered by
 * the content script; the popup is the only caller.
 */
export interface GetPageProtectionStateRequest {
  type: 'GET_PAGE_PROTECTION_STATE';
}

/**
 * How a supported page's message box was last found.
 *
 * `adapter` is the intended case. `generic` means the site's markup no longer
 * matches what the extension knows and the page's own paste target was used
 * instead — protection held, on a guess. `none` means it did not. `null` says
 * no paste has asked yet.
 */
export type ComposerMatchState = 'adapter' | 'generic' | 'none';

export interface PageProtectionStateResponse {
  type: 'PAGE_PROTECTION_STATE';
  payload: {
    composerMatch: ComposerMatchState | null;
  };
}

export interface OcrImageRequest {
  type: 'OCR_IMAGE';
  payload: {
    requestId: string;
    /** The image as a data: URL (runtime messages cannot carry binary data). */
    dataUrl: string;
    config?: DetectionOptions;
  };
}

export interface OcrResultResponse {
  type: 'OCR_RESULT';
  payload: {
    requestId: string;
    /** Why nothing was read, when that is the case. */
    status: 'ok' | 'not-installed' | 'unreadable' | 'failed';
    text: string;
    spans: PiiSpan[];
    /** Pixel boxes in the original image for each span (same order); empty when the item could not be located. */
    boxes: Array<Array<{ x0: number; y0: number; x1: number; y1: number }>>;
    meanConfidence: number;
    /** Set for an image whose text was seen but mostly not read (tilted, blurred, handwritten). */
    unclear?: boolean;
    ms: number;
    /** Incomplete model coverage must survive conversion to a file scan. */
    nerCoverage?: NerCoverage;
    /** Where the time went: reading the text out of the file, then the detection stages. */
    extractMs?: number;
    stages?: DetectionStageTimings;
    message?: string;
    /** Set for PDFs: how each page was read. */
    pdf?: {
      pages: Array<{ page: number; kind: 'text' | 'ocr' | 'not-read' }>;
      truncated: boolean;
      unreadScans: number;
      unreadReason: 'no-ocr' | 'limit' | null;
      /** Scanned pages whose text was seen but mostly not read. */
      unclearScans?: number;
      pageCount: number;
    };
  };
}

export interface RedactPdfRequest {
  type: 'REDACT_PDF';
  payload: {
    requestId: string;
    /** The PDF as a data: URL. */
    dataUrl: string;
    /** Texts of the items to paint over, wherever they occur. */
    items: string[];
  };
}

export interface RedactPdfResponse {
  type: 'REDACT_PDF_RESULT';
  payload: {
    requestId: string;
    status: 'ok' | 'failed';
    /** The blacked-out PDF as a data: URL. */
    dataUrl?: string;
    /** Items that were not found on any page and stay visible. */
    missed: string[];
    pages: number;
    message?: string;
  };
}

export type Message =
  | RedactPdfRequest
  | RedactPdfResponse
  | OcrImageRequest
  | OcrResultResponse
  | DetectPiiRequest
  | DetectionProgressMessage
  | CancelDetectionRequest
  | DetectionCanceledResponse
  | DetectionFailedResponse
  | PiiResultResponse
  | GetNerStatusRequest
  | NerStatusResponse
  | NerStatusChangedBroadcast
  | OffscreenPingRequest
  | OffscreenPongResponse
  | LogFeedbackRequest
  | SettingsUpdatedMessage
  | OpenOptionsPageRequest
  | GetSystemCompatibilityStatusRequest
  | SystemCompatibilityStatusResponse
  | SetLocalAiDetectionRequest
  | WarmUpLocalAiRequest
  | SupportedPageActivityRequest
  | DismissCriticalLocalAiModalRequest
  | CollectSystemSignalsRequest
  | SystemSignalsResponse
  | ReRunSystemCheckRequest
  | ApplyCriticalRecommendationRequest
  | GetPageProtectionStateRequest
  | PageProtectionStateResponse;
