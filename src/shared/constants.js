export const DEFAULTS = {
  blocklist: ['youtube.com', 'facebook.com', 'twitter.com', 'instagram.com', 'reddit.com'],
  allowedTopics: [],
  challengeDuration: 10,
  claudeApiKey: '',
  claudeModel: 'claude-haiku-4-5-20251001',
  extensionEnabled: true,
  blockSubdomains: true,
  blockingMode: 'llm_check', // 'llm_check' | 'strict'
};

export const STORAGE_KEYS = {
  BLOCKLIST: 'blocklist',
  ALLOWED_TOPICS: 'allowedTopics',
  CHALLENGE_DURATION: 'challengeDuration',
  CLAUDE_API_KEY: 'claudeApiKey',
  CLAUDE_MODEL: 'claudeModel',
  EXTENSION_ENABLED: 'extensionEnabled',
  BLOCK_SUBDOMAINS: 'blockSubdomains',
  BLOCKING_MODE: 'blockingMode',
};

export const SESSION_KEYS = {
  OPTIONS_UNLOCKED_AT: 'options_unlocked_at',
  PENDING_CHECK_PREFIX: 'pending_check_',
  PAGE_SNAPSHOT_PREFIX: 'page_snapshot_',
};

export const LOCAL_KEYS = {
  LLM_CACHE_PREFIX: 'llm_cache_',
  STATS_PREFIX: 'stats_',
};

// Timing
export const OPTIONS_UNLOCK_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const APPROVAL_TTL_MS = 500;
export const LLM_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days — invalidated naturally when allowedTopics changes (topics are part of the cache key)
export const REDIRECT_DEBOUNCE_MS = 1000; // prevents double-redirect within the same navigation

// LLM
export const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
export const LLM_MAX_TOKENS = 512;
export const MAX_BODY_TEXT_CHARS = 12000;

// Challenge
export const MIN_CHALLENGE_PHRASE_LENGTH = 80;
export const CHALLENGE_DURATION_MIN = 0;
export const CHALLENGE_DURATION_MAX = 120;

// Review
export const REVIEW_TIMEOUT_MS = 7000; // max wait for snapshot before forcing a rescue
