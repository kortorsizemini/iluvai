// language: TypeScript, file: handoff/types.ts, target: Node 22+/26+ (native strip-types) & any TS app
// Zero external dependencies. Erasable TS syntax only (no enums, namespaces, or parameter properties).

export type SourceId = 'khuiai' | 'rubii' | 'dokichat';

export type ContentRating = 'all' | 'pg' | 'mature' | 'unknown';

export interface UnifiedCharacter {
  /** Globally unique key: `${source}:${id}` */
  uid: string;
  source: SourceId;
  /** Primary item ID (Khui `_id`, Rubii moment `_id`, Dokichat `id`) */
  id: string;
  /** Character entity ID (Rubii `character_id`; same as `id` for Khui AI & Dokichat) */
  characterId: string;
  name: string;
  /** Display title (Rubii moment `title`, else `name`) */
  title: string;
  tagline: string;
  bio: string;
  greeting: string;
  coverUrl: string;
  avatarUrl: string;
  additionalImages: string[];
  tags: string[];
  rating: ContentRating;
  rawRating: string | number | null;
  creatorName: string;
  creatorId: string;
  chatCount: number;
  messageCount: number;
  likeCount: number;
  commentCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  webUrl: string;
  sourceTab?: string;
  extras: Record<string, unknown>;
}

export interface RawKhuiaiCreator {
  _id?: string;
  uid?: string;
  userId?: string;
  username?: string;
  displayName?: string;
  photoURL?: string;
  [key: string]: unknown;
}

export interface RawKhuiaiCharacter {
  _id: string;
  name: string;
  tagline?: string;
  greeting?: string;
  bio?: string;
  image?: string;
  additionalImages?: string[];
  animatedImage?: string | null;
  greetingImage?: string | null;
  tagList?: string[];
  initialRelationship?: Record<string, unknown>;
  roles?: unknown[];
  situations?: unknown[];
  startingScenes?: unknown[];
  supportCharacters?: unknown[];
  quests?: unknown[];
  loreBook?: Record<string, unknown>;
  loreBooks?: unknown[];
  defaultMusic?: string;
  recommendedModel?: string;
  visibility?: string;
  isSafe?: number;
  isArchived?: boolean;
  isLoreBookLocked?: boolean;
  isMultilingual?: boolean;
  chatCount?: number;
  messageCount?: number;
  postReleaseMessageCount?: number;
  likeCount?: number;
  commentCount?: number;
  giftCount?: number;
  creator?: RawKhuiaiCreator;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface RawRubiiMedia {
  id?: string;
  user_id?: string;
  filename?: string;
  s3_key?: string;
  file_type?: string;
  file_size?: number;
  mime_type?: string;
  uploaded_at?: string;
  metadata?: {
    width?: number;
    height?: number;
    focal?: {
      x: number;
      y: number;
      box?: number[];
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface RawRubiiMoment {
  _id: string;
  title?: string;
  description?: string;
  character_id?: string;
  tags?: string[];
  tags_canonical?: string[];
  cover?: RawRubiiMedia | null;
  avatar?: RawRubiiMedia | null;
  like?: number;
  chat?: number;
  name?: string;
  author_name?: string;
  rate?: string;
  /** Optional fields populated when enriched via /api/v2/moment/:id */
  opening?: string;
  setting?: string;
  user_bio?: string;
  created_at?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export interface RawDokichatRole {
  id: string;
  role_name?: string;
  age?: string;
  occupation?: string;
  back_story?: string;
  greeting?: string;
  introduction?: string;
  public_info?: string;
  role_avatar_full?: string;
  tag?: string[];
  creator_id?: string;
  creator_name?: string;
  is_liked?: boolean;
  like_num?: string | number;
  total_messages_string?: string | number;
  show_recommend?: boolean;
  voice_id?: string;
  voice_url?: string | null;
  _source_tab?: string;
  /** Optional fields populated when enriched via /api/go/role/get_role_info */
  first_message?: string;
  created_time?: string | number;
  [key: string]: unknown;
}

const RUBII_CDN_BASE = 'https://cdn.rubii.ai';

export function buildRubiiImageUrl(
  media: RawRubiiMedia | null | undefined,
  opts?: { width?: number; height?: number; quality?: number }
): string {
  const s3Key = media?.s3_key?.trim();
  if (!s3Key) return '';
  const path = s3Key.startsWith('/') ? s3Key : `/${s3Key}`;
  if (opts?.width || opts?.height) {
    const parts: string[] = [];
    if (opts.width) parts.push(`width=${Math.round(opts.width)}`);
    if (opts.height) parts.push(`height=${Math.round(opts.height)}`);
    parts.push('fit=cover');
    parts.push(`quality=${opts.quality ?? 80}`);
    parts.push('format=auto');
    return `${RUBII_CDN_BASE}/cdn-cgi/image/${parts.join(',')}${path}`;
  }
  return `${RUBII_CDN_BASE}${path}`;
}

export function buildWebUrl(source: SourceId, id: string, characterId?: string): string {
  if (source === 'khuiai') {
    return `https://www.khuiai.com/th/character/${encodeURIComponent(id)}`;
  }
  if (source === 'rubii') {
    const target = characterId || id;
    return `https://rubii.ai/th/character/${encodeURIComponent(target)}`;
  }
  return `https://www.dokichat.club/th/role/${encodeURIComponent(id)}`;
}

export function parseCompactNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.round(val) : 0;
  }
  if (typeof val !== 'string') return 0;
  const cleaned = val.trim().replace(/,/g, '').replace(/\s+/g, '').toUpperCase();
  if (!cleaned) return 0;
  const match = cleaned.match(/^([+-]?\d+(?:\.\d+)?)([KMB])?\+?$/);
  if (!match) {
    const fallback = Number.parseFloat(cleaned);
    return Number.isFinite(fallback) ? Math.round(fallback) : 0;
  }
  const num = Number.parseFloat(match[1]);
  const suffix = match[2];
  const mult = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1;
  return Math.round(num * mult);
}

function mapKhuiaiRating(isSafe?: number): ContentRating {
  if (isSafe === 0 || isSafe === 1) return 'pg';
  if (typeof isSafe === 'number' && isSafe >= 2) return 'mature';
  return 'unknown';
}

function mapRubiiRating(rate?: string): ContentRating {
  const norm = (rate ?? '').trim().toUpperCase();
  if (!norm) return 'unknown';
  if (norm === 'G' || norm === 'ALL' || norm === 'SFW') return 'all';
  if (norm === 'PG' || norm === 'PG-13' || norm === 'PG13' || norm === 'TEEN') return 'pg';
  if (norm === 'R' || norm === 'R18' || norm === 'NC' || norm === 'NSFW' || norm === '18+' || norm === 'MATURE') {
    return 'mature';
  }
  return 'unknown';
}

export function normalizeKhuiai(raw: RawKhuiaiCharacter): UnifiedCharacter {
  const id = String(raw._id ?? '');
  const name = (raw.name ?? '').trim();
  const creator = raw.creator ?? {};
  const additionalImages = Array.isArray(raw.additionalImages)
    ? raw.additionalImages.filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];

  return {
    uid: `khuiai:${id}`,
    source: 'khuiai',
    id,
    characterId: id,
    name,
    title: name,
    tagline: (raw.tagline ?? '').trim(),
    bio: (raw.bio ?? '').trim(),
    greeting: (raw.greeting ?? '').trim(),
    coverUrl: (raw.image ?? '').trim(),
    avatarUrl: (raw.image ?? '').trim(),
    additionalImages,
    tags: Array.isArray(raw.tagList) ? raw.tagList.filter((t): t is string => typeof t === 'string') : [],
    rating: mapKhuiaiRating(raw.isSafe),
    rawRating: typeof raw.isSafe === 'number' ? raw.isSafe : null,
    creatorName: String(creator.displayName ?? creator.username ?? '').trim(),
    creatorId: String(creator.userId ?? creator.uid ?? creator._id ?? '').trim(),
    chatCount: parseCompactNumber(raw.chatCount),
    messageCount: parseCompactNumber(raw.messageCount),
    likeCount: parseCompactNumber(raw.likeCount),
    commentCount: parseCompactNumber(raw.commentCount),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    webUrl: buildWebUrl('khuiai', id),
    extras: {
      initialRelationship: raw.initialRelationship ?? null,
      roles: raw.roles ?? [],
      situations: raw.situations ?? [],
      startingScenes: raw.startingScenes ?? [],
      supportCharacters: raw.supportCharacters ?? [],
      quests: raw.quests ?? [],
      defaultMusic: raw.defaultMusic ?? null,
      greetingImage: raw.greetingImage ?? null,
      animatedImage: raw.animatedImage ?? null,
      isLoreBookLocked: Boolean(raw.isLoreBookLocked),
      isMultilingual: Boolean(raw.isMultilingual),
      recommendedModel: raw.recommendedModel ?? null,
      giftCount: parseCompactNumber(raw.giftCount),
    },
  };
}

export function normalizeRubii(raw: RawRubiiMoment): UnifiedCharacter {
  const id = String(raw._id ?? '');
  const characterId = String(raw.character_id ?? id);
  const name = (raw.name ?? raw.title ?? '').trim();
  const title = (raw.title ?? raw.name ?? '').trim();
  const coverUrl = buildRubiiImageUrl(raw.cover);
  const avatarUrl = buildRubiiImageUrl(raw.avatar) || coverUrl;
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [];

  return {
    uid: `rubii:${id}`,
    source: 'rubii',
    id,
    characterId,
    name,
    title,
    tagline: (raw.description ?? '').trim(),
    bio: (raw.description ?? '').trim(),
    greeting: typeof raw.opening === 'string' ? raw.opening.trim() : '',
    coverUrl,
    avatarUrl,
    additionalImages: [],
    tags,
    rating: mapRubiiRating(raw.rate),
    rawRating: raw.rate ?? null,
    creatorName: (raw.author_name ?? '').trim(),
    creatorId: String(raw.cover?.user_id ?? raw.avatar?.user_id ?? '').trim(),
    chatCount: parseCompactNumber(raw.chat),
    messageCount: 0,
    likeCount: parseCompactNumber(raw.like),
    commentCount: 0,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : (raw.cover?.uploaded_at ?? null),
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    webUrl: buildWebUrl('rubii', id, characterId),
    extras: {
      tagsCanonical: Array.isArray(raw.tags_canonical) ? raw.tags_canonical : [],
      coverMeta: raw.cover?.metadata ?? null,
      focal: raw.cover?.metadata?.focal ?? null,
      coverS3Key: raw.cover?.s3_key ?? null,
      avatarS3Key: raw.avatar?.s3_key ?? null,
      setting: raw.setting ?? null,
      userBio: raw.user_bio ?? null,
    },
  };
}

export function normalizeDokichat(raw: RawDokichatRole): UnifiedCharacter {
  const id = String(raw.id ?? '');
  const name = (raw.role_name ?? '').trim();
  const bioParts = [raw.back_story, raw.public_info]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean);
  const avatarUrl = (raw.role_avatar_full ?? '').trim();

  return {
    uid: `dokichat:${id}`,
    source: 'dokichat',
    id,
    characterId: id,
    name,
    title: name,
    tagline: (raw.introduction ?? '').trim(),
    bio: bioParts.join('\n\n'),
    greeting: (raw.greeting ?? raw.first_message ?? '').trim(),
    coverUrl: avatarUrl,
    avatarUrl,
    additionalImages: [],
    tags: Array.isArray(raw.tag) ? raw.tag.filter((t): t is string => typeof t === 'string') : [],
    rating: 'unknown',
    rawRating: null,
    creatorName: (raw.creator_name ?? '').trim(),
    creatorId: String(raw.creator_id ?? '').trim(),
    chatCount: 0,
    messageCount: parseCompactNumber(raw.total_messages_string),
    likeCount: parseCompactNumber(raw.like_num),
    commentCount: 0,
    createdAt: raw.created_time !== undefined && raw.created_time !== null ? String(raw.created_time) : null,
    updatedAt: null,
    webUrl: buildWebUrl('dokichat', id),
    sourceTab: raw._source_tab,
    extras: {
      age: raw.age ?? null,
      occupation: raw.occupation ?? null,
      backStory: raw.back_story ?? null,
      publicInfo: raw.public_info ?? null,
      showRecommend: Boolean(raw.show_recommend),
      voiceId: raw.voice_id || null,
      voiceUrl: raw.voice_url ?? null,
      rawLikeString: raw.like_num ?? null,
      rawMessagesString: raw.total_messages_string ?? null,
    },
  };
}
