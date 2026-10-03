import { createHash } from '#crypto'

const END_FIELD_NARRATIVE_CONTENT_TYPES = new Set([
  'dialogue', 'cutscene', 'radio', 'remote_comm', 'black_screen',
  'environment_talk', 'sns_topic', 'sns_chat', 'narration',
])
const END_FIELD_CONTENT_TYPE_ORDER = Object.freeze([
  'dialogue', 'cutscene', 'black_screen', 'radio', 'remote_comm',
  'environment_talk', 'sns_topic', 'sns_chat', 'narration',
])
export const DOCUMENT_ORDERING_VERSION = 2

/** 同时绑定 reset 代次与资料版本，避免跨 await 的读取链混用新旧记录。 */
export function corpusVersionSnapshot(store) {
  return { generation: store._generation, dataVersion: store.dataVersion }
}

export function assertCorpusVersion(store, snapshot) {
  if (snapshot.generation !== store._generation || snapshot.dataVersion !== store.dataVersion) {
    throw Object.assign(new Error('资料版本在读取期间发生变化，请重试'), {
      code: 'PACKAGE_VERSION_MISMATCH', retryable: true,
    })
  }
}

export function federatedOrder(documents, sourceOrder) {
  const byGame = new Map([['arknights', []], ['endfield', []]])
  const other = []
  for (const documentId of sourceOrder) {
    const item = documents.get(documentId)
    const game = item ? documentGame(item.document) : ''
    const target = byGame.get(game)
    if (target) target.push(documentId)
    else other.push(documentId)
  }
  if (!byGame.get('arknights').length || !byGame.get('endfield').length) return sourceOrder
  const ordered = []
  const maximum = Math.max(byGame.get('arknights').length, byGame.get('endfield').length)
  for (let index = 0; index < maximum; index += 1) {
    for (const game of ['arknights', 'endfield']) {
      const documentId = byGame.get(game)[index]
      if (documentId) ordered.push(documentId)
    }
  }
  return ordered.concat(other)
}

function naturalCompare(left, right) {
  return String(left ?? '').localeCompare(String(right ?? ''), 'zh-CN', {
    numeric: true, sensitivity: 'base',
  })
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

/**
 * 面向模型与 UI 的短篇章标识。它由 canonical document_id 确定性派生，
 * 不携带路径信息；96 bit 摘要在装载时做碰撞检测。
 */
export function documentUid(documentId) {
  const value = String(documentId ?? '')
  if (!value) return ''
  return `doc_${createHash('sha256').update(`prts-document\0${value}`, 'utf8')
    .digest('base64url').slice(0, 16)}`
}

/** 模型/界面使用的自然语言资料定位；各资料类型都带上可辨认的标题与类型。 */
export function documentGame(document = {}) {
  const explicit = String(document.game || '').trim().toLocaleLowerCase()
  if (explicit === 'arknights' || explicit === 'endfield') return explicit
  const identity = `${document.document_id || ''} ${document.source_ref_prefix || ''}`.toLocaleLowerCase()
  return identity.includes('endfield:') ? 'endfield' : 'arknights'
}

/** 将玩家可见的明日方舟关卡代号归一化为索引键（如 gt－3 → GT-3）。 */
export function normalizeStoryStageCode(value) {
  return String(value ?? '').normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/\s+/gu, '')
    .toLocaleUpperCase('en-US')
}

/** 可安全放进模型工具参数的公开关卡代号；非法资料值不进入短定位索引。 */
export function publicStoryStageCode(value, { relaxedInput = false } = {}) {
  const raw = String(value ?? '').normalize('NFKC')
  if (!relaxedInput && /[\s\p{Cc}\p{Cf}]/u.test(raw)) return ''
  const normalized = normalizeStoryStageCode(value)
  return normalized.length <= 32 && /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/u.test(normalized)
    ? normalized : ''
}

/** 清除元数据中可改写工具渲染结构的控制/换行/双向字符。 */
export function publicMetadataText(value, maximum = 256) {
  return String(value ?? '').normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, maximum)
}

function storyStageKey(stageCode, storyPart) {
  return `${normalizeStoryStageCode(stageCode)}\0${String(storyPart ?? '').trim().toLocaleLowerCase('en-US')}`
}

/** 将资料内部的 part_type 映射成 Agent 使用的玩家语义。 */
export function publicStoryPart(value) {
  const part = String(value ?? '').trim().toLocaleLowerCase('en-US')
  if (part === 'before' || part === 'after') return part
  if (part === 'story' || part === 'interlude' || part === 'body') return 'story'
  return ''
}

/** GameData 干员密录 source_story_id 末段即页面段号（目前为 1/2）。 */
export function operatorRecordSegment(document = {}) {
  if (documentGame(document) !== 'arknights' || document.document_category !== 'memory') return null
  const match = /_([1-9][0-9]*)$/u.exec(String(document.source_story_id || document.document_id || ''))
  return match ? Number(match[1]) : null
}

const CHARACTER_MATERIALS = Object.freeze({
  '干员档案': 'profile', '角色档案': 'profile',
  '模组文案': 'module',
  '干员语音': 'voice', '角色语音': 'voice',
  '时装文案': 'skin',
  '招聘合同': 'recruitment',
  '潜能与信物': 'potential',
})

export function publicCharacterMaterial(document = {}) {
  if (document.document_type !== 'character') return ''
  return CHARACTER_MATERIALS[String(document.document_category || '')] || ''
}

function normalizedLookupText(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim()
}

function operatorRecordKey(characterName, recordName, segment = '') {
  return `${normalizedLookupText(characterName)}\0${normalizedLookupText(recordName)}\0${segment}`
}

function characterMaterialKey(game, characterName, material) {
  return `${String(game || '')}\0${normalizedLookupText(characterName)}\0${String(material || '')}`
}

function naturalDocumentTitleBase(document = {}, { includeOperatorRecordSegment = true } = {}) {
  const displayTitle = publicMetadataText(document.display_title)
  if (documentGame(document) === 'endfield' && document.game) return displayTitle
  if (document.document_type === 'entity') {
    return displayTitle ? `${displayTitle} / 实体资料` : ''
  }
  if (document.document_type === 'character') return displayTitle
  if (document.document_type === 'knowledge') {
    if (document.document_kind === 'terra_journey') return `${displayTitle} / 大地巡旅`
    if (document.document_kind === 'wiki') {
      const explicitRole = String(document.wiki_role || '')
      if (explicitRole === 'story') return `${displayTitle} / 活动 Wiki`
      if (explicitRole === 'character_activity') {
        const sequence = Number.isInteger(document.sequence_index) ? ` · 第 ${document.sequence_index} 篇` : ''
        return `${displayTitle} / 角色活动 Wiki${sequence}`
      }
      if (explicitRole === 'other') return `${displayTitle} / 审校资料`
      const path = String(document.path || '')
      if (path.startsWith('stories/')) return `${displayTitle} / 活动 Wiki`
      if (path.startsWith('char_v3/prompt_')) {
        const sequence = Number.isInteger(document.sequence_index) ? ` · 第 ${document.sequence_index} 篇` : ''
        return `${displayTitle} / 角色活动 Wiki${sequence}`
      }
      if (path.startsWith('char_v3/extended_')) return `${displayTitle} / 角色补充 Wiki`
      return `${displayTitle} / 角色 Wiki`
    }
    return displayTitle
  }
  if (document.document_type === 'reference') {
    const labels = { activity_timelines: '活动时间线', char_alias: '角色别名表',
      terra_timeline: '泰拉年表' }
    return labels[displayTitle] || displayTitle
  }
  if (document.document_type !== 'story') return displayTitle
  const variation = /_variation0*(\d+)(?:\.[^./]+)?$/iu.exec(
    String(document.source_story_id || document.document_id || ''),
  )
  const identity = [...new Set([document.activity_name, document.story_code, document.story_name]
    .map((item) => publicMetadataText(item)).filter(Boolean))]
  if (!identity.length) {
    const labels = { rogue: '集成战略文本', system: '游戏系统文本', guide: '游戏教程文本' }
    const label = labels[String(document.document_category || '')] || '游戏内原文'
    const collection = publicMetadataText(
      String(document.collection_id || '').split(':').at(-1)?.split('/').at(-1), 128)
    const sequence = Number.isInteger(document.sequence_index) ? `第 ${document.sequence_index} 篇` : ''
    const fallback = [label, collection && !['other', 'obt'].includes(collection) ? collection : '', sequence,
      publicMetadataText(document.part_label, 128)].filter(Boolean).join(' · ')
    return fallback || displayTitle
  }
  const memoryPrefix = document.document_category === 'memory' && document.character_name
    ? [publicMetadataText(document.character_name), '干员密录'] : []
  const memorySegment = includeOperatorRecordSegment && memoryPrefix.length
    ? operatorRecordSegment(document) : null
  const sequenceSuffix = document.document_category === 'activity' && !document.story_code
      && Number.isInteger(document.sequence_index) ? [`第 ${document.sequence_index} 篇`] : []
  return [...memoryPrefix, ...identity, ...(memorySegment ? [`第 ${memorySegment} 段`] : []),
    publicMetadataText(document.part_label, 128), ...sequenceSuffix,
    ...(variation ? [`分支${Number(variation[1])}`] : [])]
    .map((item) => String(item || '').trim()).filter(Boolean).join(' · ')
    || displayTitle
}

/**
 * v2 联合语料使用带游戏前缀的自然标题消除跨游戏同名歧义。旧 v1
 * 文档没有 game 字段，继续保留原题面；加载器同时为显式 game 文档建立
 * 无前缀兼容索引，因此历史数据与新联合包可以并存。
 */
export function naturalDocumentTitle(document = {}) {
  const title = publicMetadataText(naturalDocumentTitleBase(document), 480)
  if (!title || !document.game) return title
  const label = documentGame(document) === 'endfield' ? '终末地' : '明日方舟'
  return publicMetadataText(title.startsWith(`${label} · `) ? title : `${label} · ${title}`, 512)
}

function legacyOperatorRecordTitle(document = {}) {
  if (!operatorRecordSegment(document)) return ''
  const title = publicMetadataText(naturalDocumentTitleBase(document,
    { includeOperatorRecordSegment: false }), 480)
  if (!title || !document.game) return title
  const label = documentGame(document) === 'endfield' ? '终末地' : '明日方舟'
  return publicMetadataText(title.startsWith(`${label} · `) ? title : `${label} · ${title}`, 512)
}

/** 行完整性规则：sha256(全部行文本以 \n 连接) === local_integrity.sha256。 */
export function computeLinesIntegrity(lines) {
  return sha256(lines.map((line) => line.text).join('\n'))
}


export class CorpusCatalog {
  constructor() {
    this._generation = 0
    this.releaseId = null
    this.dataVersion = null
    /** @type {Map<string, { packId: string, shardPath: string, index: number }>} */
    this.documents = new Map()
    /** @type {string[]} 全局稳定 document_ordinal → document_id。 */
    this.documentOrder = []
    /** @type {Map<string, string>} source_ref_prefix → document_id */
    this.prefixIndex = new Map()
    /** @type {Map<string, string>} 短 document_uid → canonical document_id */
    this.uidIndex = new Map()
    /** @type {Map<string, string[]>} display_title → document_id[]（保留同名歧义） */
    this.titleIndex = new Map()
    /** @type {Map<string, string[]>} 自然语言完整篇章标题 → document_id[] */
    this.naturalTitleIndex = new Map()
    /** @type {Map<string, string[]>} 明日方舟关卡代号\0行动前后/纯剧情 → document_id[] */
    this.storyStageIndex = new Map()
    /** @type {Map<string, string[]>} 明日方舟关卡代号 → 全部剧情 document_id[] */
    this.storyStageCodeIndex = new Map()
    /** @type {Map<string, string[]>} 角色\0密录名\0段号 → 正文 document_id[] */
    this.operatorRecordIndex = new Map()
    /** @type {Map<string, string[]>} 游戏\0角色\0资料类型 → document_id[] */
    this.characterMaterialIndex = new Map()
    /** @type {Map<string, string>} path → document_id（首个命中优先） */
    this.pathIndex = new Map()
    /** @type {Map<string, string>} source_story_id → document_id（首个命中优先） */
    this.sourceStoryIndex = new Map()
    /** @type {Map<string, object>} packId → pack-manifest */
    this.packs = new Map()
    /** @type {Map<string, string>} packId\0search_index_id -> document_id */
    this.searchIndexDocuments = new Map()
  }

  addRecord(record, packId) {
          const { document_id: documentId, source_ref_prefix: prefix } = record.document
          const ordinal = this.documentOrder.length
          this.documentOrder.push(documentId)
          this.documents.set(documentId, {
            packId,
            document: record.document, speakers: record.speakers ?? [],
            searchIndexId: record.search_index_id ?? null, ordinal,
          })
          if (prefix) this.prefixIndex.set(prefix, documentId)
          const uid = documentUid(documentId)
          const existingUid = this.uidIndex.get(uid)
          if (existingUid && existingUid !== documentId) {
            throw new Error(`CorpusStore: document_uid collision: ${uid}`)
          }
          this.uidIndex.set(uid, documentId)
          const title = record.document.display_title
          if (title) {
            const ids = this.titleIndex.get(title) ?? []
            ids.push(documentId)
            this.titleIndex.set(title, ids)
          }
          const naturalTitle = naturalDocumentTitle(record.document)
          if (naturalTitle) {
            const ids = this.naturalTitleIndex.get(naturalTitle) ?? []
            ids.push(documentId)
            this.naturalTitleIndex.set(naturalTitle, ids)
            if (record.document.game) {
              const legacyTitle = naturalDocumentTitleBase(record.document)
              if (legacyTitle && legacyTitle !== naturalTitle) {
                const legacyIds = this.naturalTitleIndex.get(legacyTitle) ?? []
                legacyIds.push(documentId)
                this.naturalTitleIndex.set(legacyTitle, legacyIds)
              }
            }
          }
          const legacyMemoryTitle = legacyOperatorRecordTitle(record.document)
          if (legacyMemoryTitle && legacyMemoryTitle !== naturalTitle) {
            const aliases = [legacyMemoryTitle]
            if (record.document.game) aliases.push(naturalDocumentTitleBase(record.document,
              { includeOperatorRecordSegment: false }))
            for (const alias of aliases) {
              if (!alias) continue
              const ids = this.naturalTitleIndex.get(alias) ?? []
              ids.push(documentId)
              this.naturalTitleIndex.set(alias, ids)
            }
          }
          const stageCode = publicStoryStageCode(record.document.story_code)
          const storyPart = publicStoryPart(record.document.part_type)
          if (documentGame(record.document) === 'arknights' && record.document.document_type === 'story'
              && record.document.document_kind === 'story' && stageCode && storyPart) {
            const key = storyStageKey(stageCode, storyPart)
            const ids = this.storyStageIndex.get(key) ?? []
            ids.push(documentId)
            this.storyStageIndex.set(key, ids)
            const codeIds = this.storyStageCodeIndex.get(stageCode) ?? []
            codeIds.push(documentId)
            this.storyStageCodeIndex.set(stageCode, codeIds)
          }
          const recordSegment = operatorRecordSegment(record.document)
          if (recordSegment && record.document.document_kind === 'story'
              && record.document.part_type === 'body') {
            const key = operatorRecordKey(record.document.character_name,
              record.document.story_name, recordSegment)
            const ids = this.operatorRecordIndex.get(key) ?? []
            ids.push(documentId)
            this.operatorRecordIndex.set(key, ids)
            const allKey = operatorRecordKey(record.document.character_name,
              record.document.story_name)
            const allIds = this.operatorRecordIndex.get(allKey) ?? []
            allIds.push(documentId)
            this.operatorRecordIndex.set(allKey, allIds)
          }
          const material = publicCharacterMaterial(record.document)
          if (material) {
            const key = characterMaterialKey(documentGame(record.document),
              record.document.character_name, material)
            const ids = this.characterMaterialIndex.get(key) ?? []
            ids.push(documentId)
            this.characterMaterialIndex.set(key, ids)
          }
          const path = record.document.path
          if (path && !this.pathIndex.has(path)) this.pathIndex.set(path, documentId)
          const sourceStoryId = record.document.source_story_id
          if (sourceStoryId && !this.sourceStoryIndex.has(sourceStoryId)) {
            this.sourceStoryIndex.set(sourceStoryId, documentId)
          }
          if (record.search_index_id) {
            this.searchIndexDocuments.set(`${packId}\0${record.search_index_id}`, documentId)
          }
  }

  finishIndex() {
    this.documentOrder = federatedOrder(this.documents, this.documentOrder)
    this.documentOrder.forEach((id, ordinal) => { this.documents.get(id).ordinal = ordinal })
  }

  /** source_ref_prefix → document_id。 */
  getDocumentIdByPrefix(prefix) {
    return this.prefixIndex.get(prefix) ?? null
  }

  /** 当前不可变资料版本中的稳定全局文档序号（0-based）。 */
  documentOrdinal(documentId) {
    return this.documents.get(String(documentId ?? ''))?.ordinal ?? null
  }

  /** 将候选文档恢复成全局稳定顺序；未知 ID 被忽略。 */
  orderedDocumentIds(documentIds = null) {
    if (documentIds == null) return [...this.documentOrder]
    const requested = new Set(documentIds)
    return this.documentOrder.filter((documentId) => requested.has(documentId))
  }

  /** 短 document_uid → canonical document_id。 */
  getDocumentIdByUid(uid) {
    return this.uidIndex.get(String(uid ?? '').trim()) ?? null
  }

  /** 按短 document_uid 取完整文档记录。 */
  async getDocumentByUid(uid) {
    const documentId = this.getDocumentIdByUid(uid)
    return documentId ? this.getDocument(documentId) : null
  }

  /** 按自然语言完整篇章标题或 display_title 取文档；短标题同名时要求改用完整标题。 */
  async getDocumentByTitle(title) {
    const normalized = String(title ?? '').trim()
    const naturalIds = this.naturalTitleIndex.get(normalized) ?? []
    const documentIds = naturalIds.length ? naturalIds : this.titleIndex.get(normalized) ?? []
    if (documentIds.length > 1) {
      // 实体来源中可能同时存在通用概念记录与后续补充的同名专页，两者的
      // model title 也完全相同，要求模型“换完整标题”无法消歧。此时稳定选择
      // 行数最多的完整投影；并列时按 document_id 排序保证跨进程一致。
      const locations = documentIds.map((documentId) => this.documents.get(documentId)).filter(Boolean)
      if (locations.length === documentIds.length
          && locations.every((item) => item.document.document_type === 'entity')) {
        const preferred = [...locations].sort((left, right) =>
          Number(right.document.line_count || 0) - Number(left.document.line_count || 0)
          || String(left.document.document_id).localeCompare(String(right.document.document_id)))[0]
        return this.getDocument(preferred.document.document_id)
      }
      throw Object.assign(new Error(
        `标题“${normalized}”对应 ${documentIds.length} 篇资料；请使用 corpus_search 返回的带资料类型完整标题`,
      ), { code: 'DOCUMENT_AMBIGUOUS' })
    }
    return documentIds.length ? this.getDocument(documentIds[0]) : null
  }

  /** 搜索结果若无法仅靠自然标题/合集名稳定回读，就公开短 document_uid。 */
  requiresDocumentUid(documentId) {
    const location = this.documents.get(String(documentId ?? ''))
    const document = location?.document
    if (!document) return false
    const title = naturalDocumentTitle(document)
    if ((this.naturalTitleIndex.get(title) ?? []).length > 1) return true
    const game = documentGame(document)
    const streamName = normalizedLookupText(game === 'endfield'
      ? document.collection_name : document.activity_name)
    if (!streamName || document.document_type !== 'story') return false
    const collections = new Set()
    for (const item of this.documents.values()) {
      const candidate = item.document
      if (documentGame(candidate) !== game || candidate.document_type !== 'story') continue
      const candidateName = normalizedLookupText(game === 'endfield'
        ? candidate.collection_name : candidate.activity_name)
      if (candidateName !== streamName) continue
      collections.add(String(candidate.collection_id || candidate.activity_id || ''))
      if (collections.size > 1) return true
    }
    return false
  }

  /** 按玩家可见关卡代号定位；省略部分时仅在全局唯一的情况下成功。 */
  async getDocumentByStoryStage(stageCode, storyPart = '') {
    const normalizedCode = publicStoryStageCode(stageCode)
    const partSupplied = storyPart !== '' && storyPart != null
    const normalizedPart = partSupplied ? publicStoryPart(storyPart) : ''
    if (!normalizedCode || (partSupplied && !normalizedPart)) return null
    const documentIds = normalizedPart
      ? this.storyStageIndex.get(storyStageKey(normalizedCode, normalizedPart)) ?? []
      : this.storyStageCodeIndex.get(normalizedCode) ?? []
    if (documentIds.length > 1) {
      const choices = documentIds.map((documentId) => {
        const document = this.documents.get(documentId)?.document || {}
        const part = publicStoryPart(document.part_type)
        const label = { before: '行动前', after: '行动后', story: '剧情' }[part] || part
        return `${label}《${naturalDocumentTitle(document)}》`
      }).filter(Boolean)
      const requestedLabel = normalizedPart
        ? ` 的${{ before: '行动前', after: '行动后', story: '剧情' }[normalizedPart]}` : ''
      throw Object.assign(new Error(
        `关卡 ${normalizedCode}${requestedLabel}对应 ${documentIds.length} 篇资料：${choices.join('、')}；请明确 story_part`,
      ), { code: 'DOCUMENT_AMBIGUOUS' })
    }
    return documentIds.length ? this.getDocument(documentIds[0]) : null
  }

  /** 该文档能否用公开 stage_code + story_part 无歧义地再次定位。 */
  hasUniqueStoryStage(documentId) {
    const document = this.documents.get(String(documentId ?? ''))?.document
    if (!document || documentGame(document) !== 'arknights') return false
    const stageCode = publicStoryStageCode(document.story_code)
    const storyPart = publicStoryPart(document.part_type)
    if (!stageCode || !storyPart) return false
    const ids = this.storyStageIndex.get(storyStageKey(stageCode, storyPart)) ?? []
    return ids.length === 1 && ids[0] === document.document_id
  }

  /** 按角色、密录名和可选段号读取密录正文。 */
  async getOperatorRecord(characterName, recordName, segment = null) {
    const normalizedSegment = segment == null ? '' : Number(segment)
    if (!normalizedLookupText(characterName) || !normalizedLookupText(recordName)
        || (normalizedSegment !== '' && (!Number.isInteger(normalizedSegment) || normalizedSegment < 1))) return null
    const ids = this.operatorRecordIndex.get(operatorRecordKey(
      characterName, recordName, normalizedSegment,
    )) ?? []
    if (ids.length > 1) {
      const segments = [...new Set(ids.map((id) => operatorRecordSegment(
        this.documents.get(id)?.document || {},
      )).filter(Boolean))].sort((a, b) => a - b)
      throw Object.assign(new Error(
        `干员“${normalizedLookupText(characterName)}”的密录“${normalizedLookupText(recordName)}”`
          + `包含 ${ids.length} 段正文${segments.length ? `（${segments.join('、')}）` : ''}；请提供 segment`,
      ), { code: 'DOCUMENT_AMBIGUOUS' })
    }
    return ids.length ? this.getDocument(ids[0]) : null
  }

  hasUniqueOperatorRecord(documentId) {
    const document = this.documents.get(String(documentId ?? ''))?.document
    const segment = operatorRecordSegment(document || {})
    if (!segment || document?.document_kind !== 'story' || document?.part_type !== 'body') return false
    const ids = this.operatorRecordIndex.get(operatorRecordKey(
      document.character_name, document.story_name, segment,
    )) ?? []
    return ids.length === 1 && ids[0] === document.document_id
  }

  /** 按玩家可见角色名与资料类别定位两款游戏的官方角色资料。 */
  async getCharacterMaterial(characterName, material, games = ['arknights', 'endfield']) {
    const ids = games.flatMap((game) => this.characterMaterialIndex.get(characterMaterialKey(
      game, characterName, material,
    )) ?? [])
    if (ids.length > 1) {
      const documents = ids.map((id) => this.documents.get(id)?.document).filter(Boolean)
      const hashes = new Set(documents.map((document) => document.text_sha256).filter(Boolean))
      if (hashes.size === 1 && documents.length === ids.length) {
        return this.getDocument([...ids].sort((a, b) => a.localeCompare(b, 'en'))[0])
      }
      const titles = documents.map((document) => naturalDocumentTitle(document))
      throw Object.assign(new Error(
        `角色“${normalizedLookupText(characterName)}”的 ${material} 资料对应 ${ids.length} 篇不同内容：${titles.join('、')}`,
      ), { code: 'DOCUMENT_AMBIGUOUS' })
    }
    return ids.length ? this.getDocument(ids[0]) : null
  }

  hasUniqueCharacterMaterial(documentId) {
    const document = this.documents.get(String(documentId ?? ''))?.document
    const material = publicCharacterMaterial(document || {})
    if (!material) return false
    const ids = this.characterMaterialIndex.get(characterMaterialKey(
      documentGame(document), document.character_name, material,
    )) ?? []
    if (ids.length === 1) return ids[0] === document.document_id
    // 终末地的男女管理员会投影成同一个展示角色；资料正文完全相同时，
    // getCharacterMaterial 会稳定选 document_id 最小者，续页也应继续使用
    // 同一个自然定位器，而不是降级成同样会歧义的重复展示标题。
    const documents = ids.map((id) => this.documents.get(id)?.document).filter(Boolean)
    const hashes = new Set(documents.map((item) => item.text_sha256).filter(Boolean))
    const preferred = [...ids].sort((left, right) => left.localeCompare(right, 'en'))[0]
    return documents.length === ids.length && hashes.size === 1 && preferred === document.document_id
  }

  /** 同名实体投影只让内容最完整的一份进入模型搜索结果。 */
  isPreferredNaturalDocument(documentId) {
    const location = this.documents.get(String(documentId || ''))
    if (!location || location.document.document_type !== 'entity') return true
    const title = naturalDocumentTitle(location.document)
    const ids = this.naturalTitleIndex.get(title) ?? []
    if (ids.length <= 1) return true
    const entityLocations = ids.map((id) => this.documents.get(id)).filter(Boolean)
    if (entityLocations.length !== ids.length
        || entityLocations.some((item) => item.document.document_type !== 'entity')) return true
    entityLocations.sort((left, right) =>
      Number(right.document.line_count || 0) - Number(left.document.line_count || 0)
      || String(left.document.document_id).localeCompare(String(right.document.document_id)))
    return entityLocations[0].document.document_id === location.document.document_id
  }

  /** 按资料内路径（如 activity_timelines.jsonl、char_alias.txt、stories/x.txt）取文档记录。 */
  async getDocumentByPath(path) {
    const documentId = this.pathIndex.get(String(path ?? ''))
    return documentId ? this.getDocument(documentId) : null
  }

  /** 按 GameData 原始 source_story_id 取文档记录（synopsis → 可读全文的桥）。 */
  async getDocumentBySourceStoryId(sourceStoryId) {
    const documentId = this.sourceStoryIndex.get(String(sourceStoryId ?? ''))
    return documentId ? this.getDocument(documentId) : null
  }

  /** 先按初始化时保留的轻量元数据过滤，再按需解压正文分片。 */
  async *iterateDocuments({ documentIds = null, predicate = null } = {}) {
    const snapshot = corpusVersionSnapshot(this)
    const ids = this.orderedDocumentIds(documentIds)
    for (const documentId of ids) {
      assertCorpusVersion(this, snapshot)
      const location = this.documents.get(documentId)
      if (!location || (predicate && !predicate(location.document, location.speakers))) continue
      const found = await this.getDocument(documentId)
      assertCorpusVersion(this, snapshot)
      if (found) yield found.record
    }
    assertCorpusVersion(this, snapshot)
  }

  /**
   * 枚举某个活动下的全部剧情 story 文档（不解压正文分片，仅用初始化保留的
   * 轻量元数据），按 collection_id + sequence_index 排序。
   * @param {{ activityId?: string, activityName?: string }} target
   * @returns {{ document: object, speakers: string[] }[]}
   */
  activityStoryDocuments({ activityId = '', activityName = '', anchorDocumentId = '' }) {
    const anchor = anchorDocumentId ? this.documents.get(String(anchorDocumentId))?.document : null
    if (anchorDocumentId && (!anchor || documentGame(anchor) !== 'arknights'
        || anchor.document_type !== 'story' || anchor.document_category !== 'activity')) return []
    const id = String(anchor?.collection_id || anchor?.activity_id || activityId || '').trim()
    const name = anchor ? '' : normalizedLookupText(activityName)
    if (!id && !name) return []
    const matches = []
    for (const location of this.documents.values()) {
      const document = location.document
      if (!document || documentGame(document) !== 'arknights'
          || document.document_type !== 'story' || document.document_kind !== 'story'
          || document.document_category !== 'activity') continue
      const source = String(document.source_story_id || document.document_id || '')
      // 教程与战斗教学不是活动剧情正文；它们有时沿用同一个 activity_name，
      // 若不剔除会把“骑兵与猎人”等活动错误合并成两个 collection。
      if (/(?:^|\/)(?:tutorial(?:_|\/)|training\/)/iu.test(source)) continue
      const byId = id && (String(document.collection_id || '') === id
        || String(document.activity_id || '') === id)
      const byName = name && normalizedLookupText(document.activity_name) === name
      if (!byId && !byName) continue
      matches.push({ document, speakers: location.speakers })
    }
    if (!id) {
      const collections = new Map()
      for (const item of matches) {
        const key = String(item.document.collection_id || item.document.activity_id || '')
        const docs = collections.get(key) ?? []
        docs.push(item)
        collections.set(key, docs)
      }
      if (collections.size > 1) {
        const choices = [...collections.values()].map((docs) => {
          const first = [...docs].sort((left, right) =>
            Number(left.document.sequence_index || 0) - Number(right.document.sequence_index || 0))[0]
          return `document_uid=${documentUid(first.document.document_id)}（《${naturalDocumentTitle(first.document)}》等 ${docs.length} 篇）`
        })
        throw Object.assign(new Error(
          `活动名“${name}”对应 ${collections.size} 个不同剧情合集：${choices.join('、')}；请先检索具体篇章，再用其 document_uid + mode="activity" 通读，不能自动合并`,
        ), { code: 'DOCUMENT_AMBIGUOUS' })
      }
    }
    matches.sort((left, right) =>
      String(left.document.collection_id || '').localeCompare(
        String(right.document.collection_id || ''), 'zh-CN', { numeric: true })
      || (Number(left.document.sequence_index || 0) - Number(right.document.sequence_index || 0))
      || String(left.document.document_id || '').localeCompare(String(right.document.document_id || '')))
    return matches
  }

  /** 按终末地任务/集合展示名枚举官方剧情碎片；同名多集合时拒绝猜测。 */
  endfieldCollectionDocuments({ collectionName = '', contentTypes = [], anchorDocumentId = '' }) {
    const anchor = anchorDocumentId ? this.documents.get(String(anchorDocumentId))?.document : null
    if (anchorDocumentId && (!anchor || documentGame(anchor) !== 'endfield'
        || anchor.document_type !== 'story' || anchor.resource_type !== 'original_story')) return []
    const name = anchor ? normalizedLookupText(anchor.collection_name) : normalizedLookupText(collectionName)
    const collectionId = String(anchor?.collection_id || '')
    if (!name && !collectionId) return []
    const allowedTypes = contentTypes.length
      ? new Set(contentTypes) : END_FIELD_NARRATIVE_CONTENT_TYPES
    const matches = []
    for (const location of this.documents.values()) {
      const document = location.document
      if (!document || documentGame(document) !== 'endfield'
          || document.document_type !== 'story' || document.document_kind !== 'story'
          || document.resource_type !== 'original_story'
          || (collectionId ? String(document.collection_id || '') !== collectionId
            : normalizedLookupText(document.collection_name) !== name)) continue
      if (!allowedTypes.has(String(document.content_type || ''))) continue
      matches.push({ document, speakers: location.speakers })
    }
    const collections = new Map()
    for (const item of matches) {
      const key = String(item.document.collection_id || '')
      const docs = collections.get(key) ?? []
      docs.push(item)
      collections.set(key, docs)
    }
    if (collections.size > 1) {
      const choices = [...collections.values()].map((docs) => {
        const types = [...new Set(docs.map((item) => item.document.content_type).filter(Boolean))]
        const first = [...docs].sort((left, right) =>
          naturalCompare(left.document.source_story_id, right.document.source_story_id))[0]
        return `document_uid=${documentUid(first.document.document_id)}（${types.join('/')} ${docs.length} 篇）`
      })
      throw Object.assign(new Error(
        `终末地集合名“${name}”对应 ${collections.size} 个不同内容集合：${choices.join('、')}；content_types 不能保证消歧，请先检索具体篇章，再用其 document_uid + mode="collection" 通读`,
      ), { code: 'DOCUMENT_AMBIGUOUS' })
    }
    matches.sort((left, right) =>
      END_FIELD_CONTENT_TYPE_ORDER.indexOf(String(left.document.content_type || ''))
        - END_FIELD_CONTENT_TYPE_ORDER.indexOf(String(right.document.content_type || ''))
      || naturalCompare(left.document.source_story_id || left.document.display_title,
        right.document.source_story_id || right.document.display_title)
      || naturalCompare(left.document.document_id, right.document.document_id))
    return matches
  }
}
