import { documentGame, documentUid, naturalDocumentTitle, publicStoryStageCode, publicStoryPart } from './catalog.js'
import { END_FIELD_STORY_CONTENT_TYPES, projectReadPublic, readContractFromCursor } from './read.js'
import { WIKI_SECTION_VALUES } from './wiki.js'
const DATA_VERSION_PATTERN = /^[0-9a-f]{64}$/

const RESOURCE_TYPES = ['story', 'character_profile', 'character_module', 'character_voice',
  'character_skin', 'operator_record', 'character_bundle', 'character_wiki', 'story_wiki',
  'character_activity_wiki', 'reviewed_wiki',
  'terra_journey', 'entity_profile', 'reference',
  'original_story', 'archive', 'knowledge', 'wiki', 'character_story', 'timeline']

const CONTENT_TYPES = ['dialogue', 'cutscene', 'radio', 'remote_comm', 'black_screen',
  'environment_talk', 'sns_topic', 'sns_chat', 'narration', 'archive', 'knowledge']

const stringList = (description) => ({ type: 'array', items: { type: 'string' }, description })

export const SEARCH_PARAMETERS = {
  type: 'object', additionalProperties: false,
  properties: {
    query: { type: 'string', description: '短搜索词：实体名、篇章展示名、活动名或原句片段；不要直接提交整句研究问题' },
    resource_types: { type: 'array', items: { type: 'string', enum: RESOURCE_TYPES },
      description: '资料类型；character_bundle 可一次查看角色档案、模组、语音和密录' },
    games: { type: 'array', items: { type: 'string', enum: ['arknights', 'endfield'] },
      description: '可选游戏过滤；省略时在同一次调用中同时检索明日方舟与终末地' },
    content_types: { type: 'array', items: { type: 'string', enum: CONTENT_TYPES },
      description: '统一内容形式，例如 dialogue、cutscene、radio、sns_chat；两款游戏使用相同参数' },
    collection_names: stringList('上级资料集合展示名；明日方舟活动与终末地任务都使用此字段'),
    character_names: stringList('角色展示名，如“凯尔希”'),
    story_names: stringList('剧情篇章的展示名，如“晶簇之内”；不要填写内部 story_id 或路径'),
    activity_names: stringList('活动展示名'),
    wiki_sections: { type: 'array', items: { type: 'string', enum: WIKI_SECTION_VALUES },
      description: 'Wiki 标签字段，可与资料类型、角色、活动和 query 组合；角色页常用相关活动/相关角色/剧情高光，活动页常用剧情总结/关键人物/角色剧情概括' },
    entity_names: stringList('只返回出现指定实体的行'),
    speakers: stringList('结构化说话人展示名，只匹配亲口台词；适合查某人亲口说过什么'),
    match_mode: { type: 'string', enum: ['literal', 'regex'],
      description: '默认 literal 连续字面匹配；除非必须，不使用受限 regex' },
    context_terms: { type: 'array', items: { type: 'string' },
      description: '要求命中附近同时出现的语境词（最多 8 个）' },
    after: { type: 'object', additionalProperties: false,
      description: '版本绑定的下一页锚点；与原 query 和过滤条件一起原样提交上次返回的 next_after',
      required: ['data_version', 'resource_type', 'title', 'position'], properties: {
        data_version: { type: 'string',
          description: '上一页所用资料包的完整 SHA-256 版本；版本切换后必须重新搜索' },
        resource_type: { type: 'string', enum: RESOURCE_TYPES },
        title: { type: 'string', description: '上一页扫描到的资料自然标题' },
        position: { type: 'integer', description: '该标题在当前资料版本中的顺序位置（0..10000000）' },
      } },
  },
}


export const READ_PARAMETERS = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '未使用其他定位器时，填写资料完整展示标题；不得与 document_uid 同时提交' },
    document_uid: { type: 'string',
      description: '仅在搜索结果提示同名歧义时原样复制 doc_ 开头的稳定定位；它替代 title，不得与 title 同时提交；可配合 mode=activity/collection 选择所属合集' },
    stage_code: { type: 'string', description: '明日方舟游戏内关卡代号，如 15-17、GT-3、TW-ST-1' },
    story_part: { type: 'string', enum: ['before', 'after', 'story'],
      description: '关卡存在多篇剧情时用于消歧：before=行动前，after=行动后，story=纯剧情/幕间；单篇关卡可省略' },
    character_name: { type: 'string', description: '角色展示名；与 record_name 或 material 配合' },
    record_name: { type: 'string', description: '明日方舟干员密录名称；多段密录再提供 segment' },
    segment: { type: 'integer', description: '干员密录段号，如 1、2' },
    material: { type: 'string', enum: ['profile', 'module', 'voice', 'skin', 'recruitment', 'potential'],
      description: '角色资料类别；profile=档案、module=模组、voice=语音、skin=时装' },
    game: { type: 'string', enum: ['arknights', 'endfield'],
      description: '角色资料在双模块同名时用于消歧；其他定位器不要填写' },
    activity_name: { type: 'string', description: '明日方舟活动展示名；按活动连续阅读全部剧情' },
    collection_name: { type: 'string', description: '终末地任务或剧情集合展示名；跨碎片连续阅读' },
    content_types: { type: 'array', items: { type: 'string', enum: END_FIELD_STORY_CONTENT_TYPES },
      description: '终末地集合可选内容形式过滤；续页时原样保留' },
    line: { type: 'integer', description: 'around 的中心官方行号；与 mode=document 同用时表示续读起始行' },
    position: { type: 'integer', description: '活动/任务连续阅读的下一位置；只从 page.continuation 原样复制' },
    mode: { type: 'string', enum: ['document', 'activity', 'collection'],
      description: '单篇全文用 document；活动用 activity；终末地任务集合用 collection。title 不会自动推断，必须配 line、section 或 mode=document；document_uid、关卡、密录和角色资料可自动推断单篇全文' },
    section: { type: 'string', enum: WIKI_SECTION_VALUES, description: '读取 Wiki 标签字段' },
    before: { type: 'integer', description: 'around 前文行数，默认 3，上限 100' },
    after: { type: 'integer', description: 'around 后文行数，默认 3，上限 100' },
    cursor: { type: 'string', description: '仅兼容旧会话中的不透明游标；新调用应原样提交上次结果的 page.continuation' },
    data_version: { type: 'string', description: '续页时原样提交 page.continuation.data_version，防止版本切换后混读' },
    max_lines: { type: 'integer', description: '最多返回行数，默认 100，上限 500；只限制输出量，不能代替 line、section 或 mode' },
    max_chars: { type: 'integer', description: '最多返回字符数，默认 12000，上限 100000；只限制输出量，不能代替 line、section 或 mode' },
  },
  additionalProperties: false,
}


export function projectReadToolValue(response, store) {
  const projected = projectReadPublic(response)
  const continuation = projected.page?.continuation
  if (continuation?.mode === 'document') {
    if (!continuation.stage_code && !continuation.record_name && !continuation.material
        && store.requiresDocumentUid?.(response.document?.document_id)) {
      projected.page.continuation = {
        document_uid: documentUid(response.document.document_id), mode: 'document',
        line: continuation.line, data_version: continuation.data_version,
      }
    }
    const uniqueStage = continuation.stage_code && continuation.story_part
      && store.hasUniqueStoryStage(response.document?.document_id)
    const uniqueRecord = continuation.record_name
      && store.hasUniqueOperatorRecord(response.document?.document_id)
    const uniqueMaterial = continuation.material
      && store.hasUniqueCharacterMaterial(response.document?.document_id)
    if (!projected.page.continuation.document_uid
        && (continuation.stage_code || continuation.record_name || continuation.material)
        && !uniqueStage && !uniqueRecord && !uniqueMaterial) {
      projected.page.continuation = {
        title: projected.primary.title, mode: 'document', line: continuation.line,
        data_version: continuation.data_version,
      }
    }
  }
  const sources = new Map()
  for (const source of response.stream?.sources || []) {
    if (source?.document_id) sources.set(String(source.document_id), { ...source })
  }
  for (const line of response.content?.format === 'lines' ? response.content.lines || [] : []) {
    const documentId = String(line.document_id || response.document?.document_id || '')
    if (!documentId) continue
    const location = store.documents.get(documentId)?.document || {}
    const current = sources.get(documentId) || {
      document_id: documentId,
      document_uid: documentUid(documentId),
      title: String(line.document_title || naturalDocumentTitle(location) || projected.primary?.title || ''),
      line_start: Number(line.line_number), line_end: Number(line.line_number),
    }
    current.line_start = Math.min(current.line_start, Number(line.line_number))
    current.line_end = Math.max(current.line_end, Number(line.line_number))
    sources.set(documentId, current)
  }
  if (!sources.size && response.document?.document_id) {
    sources.set(response.document.document_id, {
      document_id: String(response.document.document_id),
      document_uid: documentUid(response.document.document_id),
      title: String(projected.primary?.title || naturalDocumentTitle(response.document)),
      line_start: Number(projected.primary?.selection?.line_start || 1),
      line_end: Number(projected.primary?.selection?.line_end || 1),
    })
  }
  const allSources = [...sources.values()]
  return { ...projected, presentation: {
    document_id: String(response.document?.document_id ?? ''),
    data_version: String(response.data_version ?? ''),
    sources: allSources.slice(0, 128),
    sources_truncated: allSources.length > 128,
  } }
}


export const TIMELINE_PARAMETERS = {
  type: 'object', additionalProperties: false,
  properties: {
    query: { type: 'string', description: '可选的事件正文短语（≤200 字符）。人物应优先放入 entity_names 以自动展开别名' },
    activity_names: { type: 'array', items: { type: 'string' }, description: '活动展示名，例如“孤星”（≤20 项）' },
    entity_names: { type: 'array', items: { type: 'string' }, description: '角色或实体展示名；工具会用别名图鉴自动裂变后检索（≤20 项）' },
    year_start: { type: 'integer', description: '起始年份（含）；可单独使用' },
    year_end: { type: 'integer', description: '结束年份（含）；可单独使用' },
    source_marker: { type: 'string', description: '反查模式：原样复制时间线结果方括号内的年表出处标记（年表出处:tle_ 开头）' },
    max_results: { type: 'integer', description: '最多返回事件数，默认 20，上限 100' },
  },
}

export const CLOUD_SEARCH_PARAMETERS = {
  type: 'object', additionalProperties: false, required: ['query'],
  properties: {
    query: { type: 'string', description: '改写为语义完整、适合向量检索的自然语言' },
    games: { type: 'array', items: { type: 'string', enum: ['arknights', 'endfield'] },
      description: '可选游戏范围；省略时同一次调用同时检索明日方舟与终末地' },
    depth: { type: 'string', enum: ['fast', 'standard', 'deep'],
      description: '兼容字段；不会改变云端主站的检索路由。回答深度由 Agent 自己的运行模式控制，通常省略' },
    evidence_policy: { type: 'string', enum: ['mixed', 'original_only'],
      description: 'mixed=完整复用 PRTS.chat 主站检索、审核与 Cleaner；original_only=只运行官方剧情原文向量路线' },
    options: {
      type: 'object', additionalProperties: false,
      description: '通常省略。只有用户记得一句原文大意且措辞可能不准时，选择官方剧情单句向量路线',
      properties: {
        search_intent: {
          type: 'string', enum: ['single_sentence_search', 'scene_search'],
          description: 'single_sentence_search 检索官方剧情单句向量表，并执行原有 LLM 验证；scene_search 检索事件过程和人物互动场景',
        },
      },
    },
  },
}

export const CLOUD_INSPECT_PARAMETERS = {
  type: 'object', additionalProperties: false,
  description: '查看最近一次云端检索的指定区段；request_id 由运行时自动注入',
  properties: {
    games: { type: 'array', items: { type: 'string', enum: ['arknights', 'endfield'] },
      description: '只查看指定游戏的候选、来源或事件；省略时查看联合状态' },
    section: { type: 'string', enum: ['summary', 'candidates', 'selected_sources', 'events', 'trace_steps', 'answer_context'],
      description: '默认 summary' },
    cursor: { type: 'integer', description: '分页游标：原样复制上次返回的 next_cursor' },
    limit: { type: 'integer', description: '本页条数' },
    channels: stringList('按渠道过滤（candidates/events）'),
    query_variants: stringList('按查询变体过滤'),
    retrievers: stringList('按检索器过滤'),
    source_types: { type: 'array', items: { type: 'string' }, description: '按来源类型过滤' },
    statuses: { type: 'array', items: { type: 'string' }, description: '按候选状态过滤' },
    stages: stringList('按处理阶段过滤'),
    candidate_ids: stringList('按候选 ID 精确过滤'),
    evidence_ids: stringList('按证据 ID 精确过滤'),
    event_sequence_from: { type: 'integer', description: '事件序号下界（含）' },
    event_sequence_to: { type: 'integer', description: '事件序号上界（含）' },
    event_time_from: { type: 'string', description: '事件时间下界' },
    event_time_to: { type: 'string', description: '事件时间上界' },
    content_mode: { type: 'string', enum: ['none', 'preview', 'full'],
      description: 'none 只取结构字段；preview 返回受限正文；full 返回该页完整正文' },
    content_max_chars: { type: 'integer', description: '正文字符上限' },
  },
}


export async function modelReadToContract(args = {}, store, enabledGames = ['arknights', 'endfield']) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw Object.assign(new Error('读取参数必须是对象'), { code: 'INVALID_REQUEST' })
  }
  let expectedDataVersion
  if (args.data_version !== undefined) {
    expectedDataVersion = String(args.data_version)
    if (!DATA_VERSION_PATTERN.test(expectedDataVersion)) {
      throw Object.assign(new Error('data_version 必须是续页结果给出的 64 位小写 SHA-256'),
        { code: 'INVALID_REQUEST' })
    }
  }
  const requireEnabled = (found) => {
    if (!found) return
    const game = documentGame(found.record.document)
    if (!enabledGames.includes(game)) {
      throw Object.assign(new Error(`当前未启用${game === 'endfield' ? '终末地' : '明日方舟'}资料`),
        { code: 'INVALID_REQUEST' })
    }
  }
  if (args.cursor !== undefined) {
    const allowed = new Set(['cursor', 'title', 'stage_code', 'story_part', 'mode',
      'max_lines', 'max_chars', 'data_version'])
    if (Object.keys(args).some((key) => !allowed.has(key))) {
      throw Object.assign(new Error('旧 cursor 只能附带定位器、mode=document、max_lines/max_chars'),
        { code: 'INVALID_REQUEST' })
    }
    const restored = readContractFromCursor(args.cursor)
    const restoredRecord = await store.getDocument(restored.locator.document_id)
    if (!restoredRecord) {
      throw Object.assign(new Error('cursor 指向的资料不存在'), { code: 'CURSOR_INVALID' })
    }
    requireEnabled(restoredRecord)
    if (args.mode !== undefined && args.mode !== 'document') {
      throw Object.assign(new Error('旧 cursor 只兼容 mode=document'), { code: 'INVALID_REQUEST' })
    }
    const hasCursorStageLocator = args.stage_code !== undefined || args.story_part !== undefined
    if (args.title !== undefined && hasCursorStageLocator) {
      throw Object.assign(new Error('title 与 stage_code/story_part 是两种定位方式，不能同时提供'),
        { code: 'INVALID_REQUEST' })
    }
    if (args.title !== undefined) {
      const record = await store.getDocumentByTitle(String(args.title).trim())
      if (!record || record.record.document.document_id !== restored.locator.document_id) {
        throw Object.assign(new Error('title 与 cursor 指向的资料不一致；请使用 cursor 对应的完整标题'),
          { code: 'INVALID_REQUEST' })
      }
    }
    if (hasCursorStageLocator) {
      if (!enabledGames.includes('arknights')) {
        throw Object.assign(new Error('关卡代号定位仅用于明日方舟，但当前未启用明日方舟资料'),
          { code: 'INVALID_REQUEST' })
      }
      const stageCode = publicStoryStageCode(args.stage_code, { relaxedInput: true })
      const storyPart = args.story_part === undefined ? '' : publicStoryPart(args.story_part)
      if (!stageCode || (args.story_part !== undefined && !storyPart)) {
        throw Object.assign(new Error('旧 cursor 使用关卡定位时必须提供有效的 stage_code/story_part'),
          { code: 'INVALID_REQUEST' })
      }
      const record = await store.getDocumentByStoryStage(stageCode, storyPart)
      if (!record || record.record.document.document_id !== restored.locator.document_id) {
        throw Object.assign(new Error('stage_code/story_part 与 cursor 指向的资料不一致'),
          { code: 'INVALID_REQUEST' })
      }
    }
    return { ...restored,
      ...(expectedDataVersion ? { expected_data_version: expectedDataVersion } : {}), limits: {
      ...restored.limits,
      ...(args.max_lines !== undefined ? { max_lines: args.max_lines } : {}),
      ...(args.max_chars !== undefined ? { max_chars: args.max_chars } : {}),
    } }
  }
  const allowed = new Set(['title', 'document_uid', 'stage_code', 'story_part', 'character_name', 'record_name',
    'segment', 'material', 'game', 'activity_name', 'collection_name', 'content_types',
    'line', 'position', 'mode', 'section', 'before', 'after', 'max_lines', 'max_chars',
    'data_version'])
  if (Object.keys(args).some((key) => !allowed.has(key))) {
    throw Object.assign(new Error('corpus_read 包含不支持的参数'), { code: 'INVALID_REQUEST' })
  }

  const hasTitle = args.title !== undefined
  const hasDocumentUid = args.document_uid !== undefined
  const hasStageLocator = args.stage_code !== undefined || args.story_part !== undefined
  const hasRecordLocator = args.record_name !== undefined || args.segment !== undefined
  const hasMaterialLocator = args.material !== undefined
  const hasActivityLocator = args.activity_name !== undefined
  const hasCollectionLocator = args.collection_name !== undefined
  const locatorCount = [hasTitle, hasDocumentUid, hasStageLocator, hasRecordLocator, hasMaterialLocator,
    hasActivityLocator, hasCollectionLocator].filter(Boolean).length
  if (locatorCount !== 1) {
    throw Object.assign(new Error(
      '必须且只能提供一种定位方式：title、document_uid、stage_code、角色密录、角色资料、activity_name 或 collection_name；document_uid 会替代 title，不要同时提交二者',
    ), { code: 'INVALID_REQUEST' })
  }
  if (args.character_name !== undefined && !hasRecordLocator && !hasMaterialLocator) {
    throw Object.assign(new Error('character_name 必须与 record_name 或 material 配合'),
      { code: 'INVALID_REQUEST' })
  }
  if (args.game !== undefined && !hasMaterialLocator) {
    throw Object.assign(new Error('game 只用于角色资料定位'), { code: 'INVALID_REQUEST' })
  }
  if (hasMaterialLocator && !['profile', 'module', 'voice', 'skin', 'recruitment', 'potential']
    .includes(args.material)) {
    throw Object.assign(new Error('material 仅支持 profile/module/voice/skin/recruitment/potential'),
      { code: 'INVALID_REQUEST' })
  }
  if (args.game !== undefined && !['arknights', 'endfield'].includes(args.game)) {
    throw Object.assign(new Error('game 仅支持 arknights 或 endfield'), { code: 'INVALID_REQUEST' })
  }
  const uidStreamMode = hasDocumentUid && (args.mode === 'activity' || args.mode === 'collection')
  if (args.content_types !== undefined && !(hasCollectionLocator || (hasDocumentUid && args.mode === 'collection'))) {
    throw Object.assign(new Error('content_types 只用于终末地 collection_name 连续阅读'),
      { code: 'INVALID_REQUEST' })
  }
  if (args.position !== undefined && !hasActivityLocator && !hasCollectionLocator && !uidStreamMode) {
    throw Object.assign(new Error('position 只用于活动或任务集合续读'), { code: 'INVALID_REQUEST' })
  }

  if (hasActivityLocator || hasCollectionLocator || uidStreamMode) {
    const expectedMode = hasActivityLocator ? 'activity'
      : hasCollectionLocator ? 'collection' : args.mode
    if (args.mode !== undefined && args.mode !== expectedMode) {
      throw Object.assign(new Error(`${hasActivityLocator ? 'activity_name' : 'collection_name'} 必须使用 mode="${expectedMode}"`),
        { code: 'INVALID_REQUEST' })
    }
    if (args.line !== undefined || args.section !== undefined || args.before !== undefined
        || args.after !== undefined) {
      throw Object.assign(new Error('活动/任务连续阅读不能与 line、section、before 或 after 同用'),
        { code: 'INVALID_REQUEST' })
    }
    const requiredGame = expectedMode === 'activity' ? 'arknights' : 'endfield'
    if (!enabledGames.includes(requiredGame)) {
      throw Object.assign(new Error(`当前未启用${requiredGame === 'arknights' ? '明日方舟' : '终末地'}资料`),
        { code: 'INVALID_REQUEST' })
    }
    const name = String(hasActivityLocator ? args.activity_name : args.collection_name || '').trim()
    let anchorDocumentId = ''
    if (hasDocumentUid) {
      const anchor = await store.getDocumentByUid(String(args.document_uid || '').trim())
      if (!anchor) throw Object.assign(new Error('document_uid 对应的资料不存在'),
        { code: 'DOCUMENT_NOT_FOUND' })
      requireEnabled(anchor)
      if (documentGame(anchor.record.document) !== requiredGame) {
        throw Object.assign(new Error(`该 document_uid 不属于${requiredGame === 'endfield' ? '终末地任务' : '明日方舟活动'}资料`),
          { code: 'INVALID_REQUEST' })
      }
      anchorDocumentId = anchor.record.document.document_id
    } else if (!name) {
      throw Object.assign(new Error('活动/任务集合名称不能为空'), { code: 'INVALID_REQUEST' })
    }
    // 在进入执行层前先做一次歧义检查，让工具调用直接给出可操作的错误。
    try {
      const docs = hasActivityLocator
        ? store.activityStoryDocuments({ activityName: name })
        : expectedMode === 'activity'
          ? store.activityStoryDocuments({ anchorDocumentId })
          : store.endfieldCollectionDocuments({ collectionName: name, anchorDocumentId,
              contentTypes: Array.isArray(args.content_types) ? args.content_types : [] })
      if (!docs.length) throw Object.assign(new Error(
        `本地资料包中找不到${expectedMode === 'activity' ? '活动' : '终末地集合'}${name ? `“${name}”` : ''}的剧情原文`,
      ), { code: 'DOCUMENT_NOT_FOUND' })
    } catch (error) {
      throw Object.assign(new Error(error.message), { code: error.code || 'DOCUMENT_AMBIGUOUS' })
    }
    return {
      locator: hasDocumentUid ? { document_uid: String(args.document_uid).trim() }
        : { [hasActivityLocator ? 'activity_name' : 'collection_name']: name },
      selection: { mode: expectedMode, cursor: null,
        ...(args.position !== undefined ? { start_position: args.position } : {}),
        ...(args.content_types !== undefined ? { content_types: args.content_types } : {}) },
      ...(expectedDataVersion ? { expected_data_version: expectedDataVersion } : {}),
      limits: { ...(args.max_lines !== undefined ? { max_lines: args.max_lines } : {}),
        ...(args.max_chars !== undefined ? { max_chars: args.max_chars } : {}) },
    }
  }

  let locator
  if (hasStageLocator) {
    if (!enabledGames.includes('arknights')) {
      throw Object.assign(new Error('关卡代号定位仅用于明日方舟，但当前未启用明日方舟资料'),
        { code: 'INVALID_REQUEST' })
    }
    const stageCode = publicStoryStageCode(args.stage_code, { relaxedInput: true })
    const storyPart = args.story_part === undefined ? '' : publicStoryPart(args.story_part)
    if (!stageCode) {
      throw Object.assign(new Error('stage_code 必须是有效的明日方舟关卡代号，如 15-17、GT-3 或 BB-7'),
        { code: 'INVALID_REQUEST' })
    }
    if (args.story_part !== undefined && !storyPart) {
      throw Object.assign(new Error('story_part 仅支持 before（行动前）、after（行动后）或 story（纯剧情/幕间）'),
        { code: 'INVALID_REQUEST' })
    }
    if (args.section !== undefined) {
      throw Object.assign(new Error('关卡代号定位只读取官方剧情原文，不能与 Wiki section 同用'),
        { code: 'INVALID_REQUEST' })
    }
    let record
    try {
      record = await store.getDocumentByStoryStage(stageCode, storyPart)
    } catch (error) {
      throw Object.assign(new Error(error.message),
        { code: error.code || 'DOCUMENT_AMBIGUOUS' })
    }
    if (!record) {
      const partLabel = storyPart
        ? `的${{ before: '行动前剧情', after: '行动后剧情', story: '纯剧情/幕间' }[storyPart]}` : '剧情'
      throw Object.assign(new Error(
        `本地资料包中找不到关卡 ${stageCode}${partLabel}`,
      ), { code: 'DOCUMENT_NOT_FOUND' })
    }
    requireEnabled(record)
    locator = { document_id: record.record.document.document_id }
  } else if (hasRecordLocator) {
    if (!enabledGames.includes('arknights')) {
      throw Object.assign(new Error('干员密录定位仅用于明日方舟，但当前未启用明日方舟资料'),
        { code: 'INVALID_REQUEST' })
    }
    const characterName = String(args.character_name ?? '').trim()
    const recordName = String(args.record_name ?? '').trim()
    if (!characterName || !recordName) {
      throw Object.assign(new Error('干员密录定位必须同时提供 character_name 和 record_name'),
        { code: 'INVALID_REQUEST' })
    }
    if (args.segment !== undefined && (!Number.isInteger(args.segment) || args.segment < 1)) {
      throw Object.assign(new Error('segment 必须是从 1 开始的整数'), { code: 'INVALID_REQUEST' })
    }
    let record
    try {
      record = await store.getOperatorRecord(characterName, recordName, args.segment)
    } catch (error) {
      throw Object.assign(new Error(error.message), { code: error.code || 'DOCUMENT_AMBIGUOUS' })
    }
    if (!record) throw Object.assign(new Error(
      `本地资料包中找不到干员“${characterName}”的密录“${recordName}”${args.segment ? `第 ${args.segment} 段` : ''}`,
    ), { code: 'DOCUMENT_NOT_FOUND' })
    locator = { document_id: record.record.document.document_id }
  } else if (hasMaterialLocator) {
    const characterName = String(args.character_name ?? '').trim()
    if (!characterName) throw Object.assign(new Error('角色资料定位必须提供 character_name'),
      { code: 'INVALID_REQUEST' })
    const requestedGames = args.game ? [args.game] : enabledGames
    if (requestedGames.some((game) => !enabledGames.includes(game))) {
      throw Object.assign(new Error('指定的角色资料模块当前未启用'), { code: 'INVALID_REQUEST' })
    }
    let record
    try {
      record = await store.getCharacterMaterial(characterName, args.material, requestedGames)
    } catch (error) {
      throw Object.assign(new Error(error.message), { code: error.code || 'DOCUMENT_AMBIGUOUS' })
    }
    if (!record) throw Object.assign(new Error(
      `本地资料包中找不到角色“${characterName}”的 ${args.material} 资料`,
    ), { code: 'DOCUMENT_NOT_FOUND' })
    requireEnabled(record)
    locator = { document_id: record.record.document.document_id }
  } else if (hasDocumentUid) {
    const uid = String(args.document_uid || '').trim()
    const record = await store.getDocumentByUid(uid)
    if (!record) throw Object.assign(new Error(`本地资料包中找不到 document_uid=${uid}`),
      { code: 'DOCUMENT_NOT_FOUND' })
    requireEnabled(record)
    locator = { document_uid: uid }
  } else {
    const title = String(args.title ?? '').trim()
    if (!title) throw Object.assign(new Error('title 不能为空'), { code: 'INVALID_REQUEST' })
    const record = await store.getDocumentByTitle(title)
    requireEnabled(record)
    locator = { display_title: title }
  }
  const section = String(args.section ?? '').trim()
  if (section && !hasTitle) {
    throw Object.assign(new Error('section 只能与 title 定位器一起使用'), { code: 'INVALID_REQUEST' })
  }
  const naturalDocumentLocator = hasDocumentUid || hasStageLocator || hasRecordLocator || hasMaterialLocator
  const mode = args.mode || (section ? 'section' : Number.isInteger(args.line) ? 'around'
    : naturalDocumentLocator ? 'document' : '')
  if (!mode) throw Object.assign(new Error(
    '请提供 line、section 或 mode="document"；max_lines/max_chars 只限制输出量，不能代替读取方式',
  ), { code: 'INVALID_REQUEST' })
  if (!['around', 'section', 'document'].includes(mode)) {
    throw Object.assign(new Error('mode 仅支持 document；line/section 会自动选择模式'),
      { code: 'INVALID_REQUEST' })
  }
  if (mode === 'around' && !Number.isInteger(args.line)) {
    throw Object.assign(new Error('around 模式必须提供整数 line'), { code: 'INVALID_REQUEST' })
  }
  if (mode === 'section' && !section) {
    throw Object.assign(new Error('section 模式必须提供 section'), { code: 'INVALID_REQUEST' })
  }
  if (section && mode !== 'section') {
    throw Object.assign(new Error('section 只能与 mode=section 一起使用'), { code: 'INVALID_REQUEST' })
  }
  const selection = mode === 'document'
    ? { mode, cursor: null, ...(args.line !== undefined ? { start_line: args.line } : {}) }
    : mode === 'section'
          ? { mode, section }
        : { mode: 'around', center_line: args.line,
          ...(args.before !== undefined ? { before_lines: args.before } : {}),
          ...(args.after !== undefined ? { after_lines: args.after } : {}) }
  return {
    locator, selection,
    ...(expectedDataVersion ? { expected_data_version: expectedDataVersion } : {}),
    limits: { ...(args.max_lines !== undefined ? { max_lines: args.max_lines } : {}),
      ...(args.max_chars !== undefined ? { max_chars: args.max_chars } : {}) },
  }
}

/** ---- 云端渲染（output.render 用，压缩为模型可读文本） ---- */


