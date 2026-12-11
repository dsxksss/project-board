import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import demo from './demo.js';

const { STAGES, DEMO_TASKS, DEMO_REVIEWS } = demo;
const localMode = process.env.BOARD_LOCAL_MODE === '1';
const root = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(process.env.BOARD_DATA_DIR || join(root, 'data'));
const dataFile = join(dataDir, 'board.json');
const imageDir = join(dataDir, 'images');
const port = Number(process.env.BOARD_PORT || 4389);
const origin = `http://127.0.0.1:${port}`;
const publicOrigin = process.env.BOARD_PUBLIC_ORIGIN ? new URL(process.env.BOARD_PUBLIC_ORIGIN) : null;
if (publicOrigin && (publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/')) {
  throw new Error('BOARD_PUBLIC_ORIGIN 必须是无路径的 HTTPS 地址');
}
const maxImage = 4 * 1024 * 1024;
const imageTypes = {png:'image/png', jpg:'image/jpeg', gif:'image/gif', webp:'image/webp'};
const imagePath = /^\/images\/([a-f0-9]{64}\.(png|jpg|gif|webp))$/;
const dist = join(root, 'dist');

const blank = localMode || process.env.BOARD_EMPTY === '1';
let board = existsSync(dataFile) ? JSON.parse(readFileSync(dataFile, 'utf8')) : {
  tasks: blank ? [] : DEMO_TASKS,
  reviews: blank ? [] : DEMO_REVIEWS,
  comments: [],
  history: [],
  nextTask: 1,
};
board.history ??= [];
const { PROJECTS, PRODUCTS } = localMode ? localChoices() : demo;
mkdirSync(imageDir, { recursive: true });
if (!existsSync(dataFile)) persist(board);

function localChoices() {
  const configFile = join(dataDir, 'projects.json');
  const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '')) : {};
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('projects.json 必须是 JSON 对象');
  }

  function names(key, defaults) {
    const entries = Object.hasOwn(config, key) ? config[key] : defaults;
    if (!Array.isArray(entries) || entries.length === 0 ||
        entries.some(name => typeof name !== 'string' || !name.trim() || name.trim().length > 60)) {
      throw new Error('projects.json 的 ' + key + ' 须为非空名称列表，每个名称最多 60 个字符');
    }
    const trimmed = entries.map(name => name.trim());
    if (new Set(trimmed).size !== trimmed.length) throw new Error('projects.json 的 ' + key + ' 包含重复名称');
    return trimmed;
  }

  const projects = new Set(names('projects', ['项目 A', '项目 B', '私有化部署']));
  const products = new Set(names('products', ['Web', '服务端', '客户端']));
  for (const task of board.tasks) {
    if (task.project && !board.customProjects?.includes(task.project)) projects.add(task.project);
    if (task.product) products.add(task.product);
  }
  return {
    PROJECTS: Array.from(projects, (name, index) => [name, name, demo.PROJECTS[index % demo.PROJECTS.length][2]]),
    PRODUCTS: [...products],
  };
}

function boardConfig() {
  const projects = new Map(PROJECTS.map(project => [project[0], project]));
  for (const name of board.customProjects ?? []) {
    if (projects.has(name)) continue;
    projects.set(name, [name, name, demo.PROJECTS[projects.size % demo.PROJECTS.length][2]]);
  }
  return {projects:[...projects.values()], stages:STAGES, products:PRODUCTS};
}

function addProject(input) {
  const name = field(input.name, '项目名称', 60, true);
  if (name === '__all__' || name.startsWith('私有化部署 · ') || /[\x00-\x1f\x7f]/.test(name)) {
    fail(400, '请使用普通项目名称');
  }
  if (boardConfig().projects.some(project => project[0] === name)) fail(409, '项目名称已存在');
  change(next => {
    (next.customProjects ??= []).push(name);
  });
  return {name, config:boardConfig()};
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function persist(next) {
  writeFileSync(dataFile + '.tmp', JSON.stringify(next, null, 2) + '\n', 'utf8');
  renameSync(dataFile + '.tmp', dataFile);
}

function change(edit) {
  const next = structuredClone(board);
  const result = edit(next);
  persist(next);
  board = next;
  return result;
}

function taskView(task, commentCount) {
  const tags = taskTags(task);
  const view = {...task, tags, topic:tags[0] ?? '', commentCount};
  if (!task.dueDate) return view;
  const entry = board.history.findLast(entry => entry.taskId === task.id &&
    (entry.type === 'created' || entry.changes?.some(change => change.field === 'dueDate')));
  if (entry) view.dueDateSetAt = entry.at;
  return view;
}

function json(res, value, status = 200) {
  if (Array.isArray(value.tasks) || value.task) {
    const counts = new Map();
    for (const {taskId, withdrawn} of board.comments) {
      if (!withdrawn) counts.set(taskId, (counts.get(taskId) ?? 0) + 1);
    }
    const view = task => taskView(task, counts.get(task.id) ?? 0);
    value = Array.isArray(value.tasks) ? {...value, tasks:value.tasks.map(view)} : {...value, task:view(value.task)};
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    fail(415, '请求必须使用 application/json');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 24 * 1024 * 1024) fail(413, '请求体过大');
    chunks.push(chunk);
  }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(400, '无效的 JSON'); }
  if (!input || Array.isArray(input) || typeof input !== 'object') fail(400, '请求必须是 JSON 对象');
  return input;
}

function field(value, name, max, required = false) {
  if (typeof value !== 'string') fail(400, `${name}必须是文本`);
  const trimmed = value.trim();
  if (required && trimmed.length === 0) fail(400, `${name}不能为空`);
  if (trimmed.length > max) fail(400, `${name}最多 ${max} 字`);
  return trimmed;
}

function taskIn(data, id, { writable = false } = {}) {
  const found = data.tasks.find(task => task.id === id);
  if (!found) fail(404, '找不到任务 ' + id);
  if (writable && found.deletedAt) fail(409, '任务已删除，请先从回收站恢复');
  return found;
}

function deadline(value) {
  const date = field(value, '截止日期', 10);
  if (!date) return '';
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) ||
      date.startsWith('0000-') || parsed.toISOString().slice(0, 10) !== date) {
    fail(400, '截止日期必须是有效的 YYYY-MM-DD 日期');
  }
  return date;
}

function taskTags(task) {
  return task.tags ?? (task.topic ? [task.topic] : []);
}

function replacePrimaryTag(task, topic) {
  return [...new Set([topic, ...taskTags(task).slice(1)].filter(Boolean))];
}

function tagFields(input, existing) {
  if (Object.hasOwn(input, 'tags')) {
    if (Object.hasOwn(input, 'topic')) fail(400, '请只提交一种标签字段');
    if (!Array.isArray(input.tags) || input.tags.length > 12) fail(400, '最多可添加 12 个标签');
    return {tags:[...new Set(input.tags.map(tag => field(tag, '标签', 32, true)))]};
  }
  if (Object.hasOwn(input, 'topic')) {
    return {tags:replacePrimaryTag(existing, field(input.topic, '标签', 32))};
  }
  return {};
}

function taskFields(input, existing = {}) {
  const value = (name, defaultValue = '') => Object.hasOwn(input, name) ? input[name] : (existing[name] ?? defaultValue);
  const title = field(value('title'), '任务名称', 160, true);
  const project = value('project');
  const stage = value('stage', '待推进');
  if (!PROJECTS.some(([name]) => project === name) && !board.customProjects?.includes(project)) {
    fail(400, '请选择已有项目');
  }
  if (!STAGES.includes(stage)) fail(400, '请选择有效状态');
  const deployment = project === '私有化部署';
  const customer = deployment ? (field(value('customer'), '客户', 60) || '自己') : '';
  const product = deployment ? value('product') : '';
  if (deployment && !PRODUCTS.includes(product)) fail(400, '请选择部署产品');
  const dueDate = deadline(value('dueDate'));
  const remindDaily = value('remindDaily', false);
  if (typeof remindDaily !== 'boolean') fail(400, '每日提醒必须为开启或关闭');
  if (remindDaily && !dueDate && Object.hasOwn(input, 'remindDaily')) fail(400, '请先设置截止日期');
  return {
    title, project, stage, customer, product,
    ...tagFields(input, existing),
    description: field(value('description'), '任务说明', 12000),
    evidence: field(value('evidence'), '依据', 6000),
    ...(dueDate || Object.hasOwn(existing, 'dueDate') ? {dueDate} : {}),
    ...(remindDaily || Object.hasOwn(existing, 'remindDaily') ? {remindDaily: Boolean(dueDate) && remindDaily} : {}),
  };
}

function taskDisplay(task) {
  return task.product && !task.title.startsWith('[' + task.product + ']')
    ? '[' + task.product + '] ' + task.title : task.title;
}

function sourceOf(req) {
  return req.headers['x-board-source'] === 'cli' ? 'cli' : 'web';
}

function recordHistory(data, task, source, type, details = {}) {
  const entry = { id: randomUUID(), taskId: task.id, at: new Date().toISOString(), source, type, ...details };
  data.history.push(entry);
  return entry;
}

function invalidArchivedStage(task, fields) {
  return Boolean(fields.archivedAt ?? task.archivedAt) && (fields.stage ?? task.stage) !== '已完成';
}

function currentField(task, key) {
  if (key === 'tags') return taskTags(task);
  if (key === 'topic') return taskTags(task)[0] ?? '';
  return task[key];
}

function sameField(left, right) {
  return left === right || (Array.isArray(left) && Array.isArray(right) &&
    left.length === right.length && left.every((value, index) => value === right[index]));
}

function applyTaskFields(task, fields) {
  if (invalidArchivedStage(task, fields)) fail(409, '归档只适用于已完成任务，修改状态前请先恢复');
  if (Object.hasOwn(fields, 'topic')) {
    const {topic, ...other} = fields;
    fields = {...other, tags:replacePrimaryTag(task, topic)};
  }
  const changes = Object.entries(fields).filter(([key, value]) => !sameField(currentField(task, key), value)).map(([key, after]) => ({
    field: key, before: currentField(task, key) ?? (key === 'remindDaily' ? false : ''), after,
  }));
  if (changes.length) {
    Object.assign(task, fields, { revision: task.revision + 1, updated: new Date().toISOString() });
    if (Object.hasOwn(fields, 'tags')) task.topic = fields.tags[0] ?? '';
  }
  return changes;
}

function readTaskSelection(data, selection, options) {
  if (!Array.isArray(selection) || !selection.length ||
      selection.some(item => !item || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)) ||
      new Set(selection.map(item => item.id)).size !== selection.length) {
    fail(400, '请提供所选任务及其版本');
  }
  return selection.map(({id,revision}) => {
    const task = taskIn(data, id, options);
    if (task.revision !== revision) fail(409, '任务 ' + id + ' 已更新，请刷新后重试');
    return task;
  });
}

function changeSelectedTasks(selection, source, type, fieldsFor, options) {
  return change(next => {
    const tasks = readTaskSelection(next, selection, options);
    const history = [];
    for (const task of tasks) {
      const fields = fieldsFor(task);
      if (!fields) continue;
      const changes = applyTaskFields(task, fields);
      if (changes.length) history.push(recordHistory(next, task, source, type, {changes}));
    }
    return { tasks, history };
  });
}

function setArchivedTasks({ tasks, archived }, source) {
  if (typeof archived !== 'boolean') fail(400, '请选择归档或恢复操作');
  const at = new Date().toISOString();
  return changeSelectedTasks(tasks, source, archived ? 'archived' : 'restored',
    task => Boolean(task.archivedAt) === archived ? null : {archivedAt:archived ? at : ''}, {writable:true});
}

const releaseGroups = ['稳定版', '新特性版本'];

function moveSelectedGroup({tasks, target}, source) {
  if (!target || typeof target !== 'object') fail(400, '请选择目标分组');
  const {project, customer, release, product} = target;
  if (![...PROJECTS.map(([name]) => name), ...(board.customProjects ?? [])].includes(project)) fail(400, '目标项目不存在');
  if (project === 'WeMol-DataCore' ? !releaseGroups.includes(release) : release !== undefined) fail(400, '请选择有效版本分组');
  if (project === '私有化部署') field(customer, '目标客户', 60, true);
  else if (customer !== undefined || product !== undefined) fail(400, '目标项目不使用部署字段');
  return changeSelectedTasks(tasks, source, 'updated', task => {
    if (task.archivedAt) fail(409, '请先恢复已归档的任务');
    const fields = {project};
    if (project !== task.project || project === '私有化部署') {
      fields.customer = project === '私有化部署' ? customer.trim() : '';
      fields.product = project === '私有化部署' ? (task.product || product) : '';
      if (project === '私有化部署' && !PRODUCTS.includes(fields.product)) fail(400, '请选择部署产品');
    }
    if (release) {
      const tags = taskTags(task);
      if (tags.find(tag => releaseGroups.includes(tag)) !== release) {
        // Keep both release labels on dual-track tasks. Replace the old label on single-track tasks.
        const dual = releaseGroups.every(tag => tags.includes(tag));
        fields.tags = [release, ...tags.filter(tag => tag !== release && (dual || !releaseGroups.includes(tag)))];
        tagFields({tags:fields.tags}, task);
      }
    }
    return fields;
  }, {writable:true});
}

function setSelectedStages({tasks,stage}, source) {
  if (!STAGES.includes(stage)) fail(400, '请选择有效状态');
  return changeSelectedTasks(tasks, source, 'updated', task => {
    if (task.archivedAt) fail(409, '请先恢复已归档的任务');
    return {stage};
  }, {writable:true});
}

function setSelectedDeletion({tasks,deleted}, source) {
  if (typeof deleted !== 'boolean') fail(400, '请选择删除或恢复操作');
  const at = new Date().toISOString();
  return changeSelectedTasks(tasks, source, deleted ? 'deleted' : 'undeleted',
    task => Boolean(task.deletedAt) === deleted ? null : {deletedAt:deleted ? at : ''});
}

function setTaskDeletion(id, {deleted,revision}, source) {
  const {tasks,history} = setSelectedDeletion({tasks:[{id,revision}],deleted}, source);
  return {task:tasks[0],history};
}

function nextReviewNumber(data) {
  return data.nextReview ?? (Math.max(0, ...data.reviews.map(item => Number(item.id.slice(3)))) + 1);
}

function purgeSelectedTasks(selection) {
  const {ids,detachedImages} = change(next => {
    const tasks = readTaskSelection(next, selection);
    if (tasks.some(task => !task.deletedAt)) fail(409, '只能彻底删除回收站里的任务');
    const ids = new Set(tasks.map(task => task.id));

    const removedImages = new Set(next.comments.filter(comment => ids.has(comment.taskId))
      .flatMap(comment => comment.images.map(image => image.url)));
    next.tasks = next.tasks.filter(item => !ids.has(item.id));
    next.comments = next.comments.filter(comment => !ids.has(comment.taskId));
    for (const comment of next.comments) {
      comment.references = comment.references.filter(reference => !ids.has(reference));
      for (const image of comment.images) removedImages.delete(image.url);
    }
    next.nextReview = nextReviewNumber(next);
    next.reviews = next.reviews.filter(review => !ids.has(review.taskId));
    next.history = next.history.filter(entry => !ids.has(entry.taskId));
    return {ids:[...ids],detachedImages:[...removedImages]};
  });

  let imageCleanupPending = false;
  for (const url of detachedImages) {
    const asset = url.match(imagePath);
    if (!asset) continue;
    try { rmSync(join(imageDir, asset[1]), { force:true }); }
    catch (error) {
      imageCleanupPending = true;
      console.warn('无法清理已删除任务的附件', asset[1], error.code);
    }
  }
  return { ids, imageCleanupPending };
}

function purgeTask(id, {revision}) {
  const {imageCleanupPending} = purgeSelectedTasks([{id,revision}]);
  return {id,imageCleanupPending};
}

function previousFields(entry) {
  return Object.fromEntries((entry.changes ?? []).map(item => [item.field, item.before]));
}

function effectState(data, effect) {
  if (effect?.type === 'comment') {
    const comment = data.comments.find(item => item.id === effect.id);
    return comment && !comment.withdrawn;
  }
  if (effect?.type === 'review') return data.reviews.find(item => item.id === effect.id)?.decision;
}

function undoStatus(data, task, entry, undoneIds) {
  if (!entry.changes?.length && !entry.effect) return 'view-only';
  if (undoneIds.has(entry.id)) return 'undone';
  if (entry.effect?.type === 'comment' && data.history.findLast(item =>
    item.effect?.type === 'comment' && item.effect.id === entry.effect.id) !== entry) return 'conflict';
  if ((task.deletedAt && !entry.changes?.some(change => change.field === 'deletedAt')) ||
      invalidArchivedStage(task, previousFields(entry)) ||
      entry.changes?.some(change => !sameField(currentField(task, change.field), change.after))
    || (entry.effect && effectState(data, entry.effect) !== entry.effect.after)) return 'conflict';
  return 'available';
}

function taskHistory(data, task) {
  const entries = data.history.filter(item => item.taskId === task.id);
  const undone = new Set(entries.map(item => item.undoOf).filter(Boolean));
  return entries.reverse().map(entry => ({ ...entry, undoStatus: undoStatus(data, task, entry, undone) }));
}

function applyHistoryReversal(next, id, entryId, revision, source) {
  const task = taskIn(next, id);
  if (task.revision !== revision) fail(409, '任务有更新，请刷新后重试');
  const entry = next.history.find(item => item.id === entryId && item.taskId === id);
  if (!entry) fail(404, '找不到操作记录');
  const undone = new Set(next.history.map(item => item.undoOf).filter(Boolean));
  const status = undoStatus(next, task, entry, undone);
  if (status === 'undone') fail(409, '这条操作已有撤销或重做记录');
  if (status === 'conflict') fail(409, '相关字段或记录已变化，无法撤销或重做');
  if (status !== 'available') fail(400, '这条记录仅供查看');

  const fields = previousFields(entry);
  const changes = applyTaskFields(task, fields);
  const effect = entry.effect && { ...entry.effect, before: entry.effect.after, after: entry.effect.before };
  if (effect?.type === 'comment') {
    next.comments.find(item => item.id === effect.id).withdrawn = !effect.after;
  } else if (effect?.type === 'review') {
    next.reviews.find(item => item.id === effect.id).decision = effect.after;
  }
  const history = recordHistory(next, task, source, 'undo', {
    changes, ...(effect ? {effect} : {}), undoOf: entry.id,
    reversal: entry.type === 'undo' && entry.reversal !== 'redo' ? 'redo' : 'undo',
  });
  return { task, history };
}

function reverseTaskAction(input, source) {
  const { entries } = input;
  if (!Array.isArray(entries) || !entries.length ||
      entries.some(item => !item || typeof item.taskId !== 'string' ||
        typeof item.entryId !== 'string' || !Number.isSafeInteger(item.revision)) ||
      new Set(entries.map(item => item.taskId)).size !== entries.length) {
    fail(400, '请提供任务、操作记录及任务版本');
  }
  return change(next => {
    const results = entries.map(({taskId, entryId, revision}) =>
      applyHistoryReversal(next, taskId, entryId, revision, source));
    return { tasks:results.map(item => item.task), history:results.map(item => item.history) };
  });
}

function extractRefs(text) {
  return [...text.matchAll(/@([A-Z][A-Z0-9]*-\d+)(?![A-Za-z0-9_-])/g)].map(match => match[1]);
}

function detectImage(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (['GIF87a','GIF89a'].includes(buffer.toString('ascii', 0, 6))) return 'gif';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  fail(400, '图片必须是 PNG、JPEG、GIF 或 WebP');
}

function prepareImage(entry) {
  if (!entry || typeof entry.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(entry.data)) {
    fail(400, '图片数据无效');
  }
  const buffer = Buffer.from(entry.data, 'base64');
  if (!buffer.length || buffer.length > maxImage) fail(413, '每张图片最多 4 MB');
  const name = field(entry.name || '图片', '文件名', 180);
  const extension = detectImage(buffer);
  const asset = createHash('sha256').update(buffer).digest('hex') + '.' + extension;
  return { buffer, file: join(imageDir, asset), attachment: { name, url: '/images/' + asset } };
}

function addComment(id, input, source) {
  taskIn(board, id, { writable:true });
  const text = field(input.text ?? '', '评论', 8000);
  const author = field(input.author ?? '我', '署名', 60, true);
  const references = input.references ?? [];
  const images = input.images ?? [];
  if (!Array.isArray(references) || references.length > 30) fail(400, '最多引用 30 条任务');
  if (!Array.isArray(images) || images.length > 4) fail(400, '每条评论最多 4 张图片');
  const refs = [...new Set([...extractRefs(text), ...references])];
  if (refs.length > 30) fail(400, '最多引用 30 条任务');
  for (const ref of refs) taskIn(board, ref);
  if (!text && !images.length && !refs.length) fail(400, '请填写评论、引用任务或添加图片');
  const prepared = images.map(prepareImage);
  const comment = {
    id: randomUUID(), taskId: id, text, author, references: refs,
    images: prepared.map(image => image.attachment), created: new Date().toISOString(),
  };
  for (const image of prepared) {
    if (!existsSync(image.file)) writeFileSync(image.file, image.buffer, { flag: 'wx' });
  }
  return change(next => {
    next.comments.push(comment);
    recordHistory(next, taskIn(next, id), source, 'comment', {
      commentId: comment.id, author, excerpt: text.slice(0, 160),
      imageCount: comment.images.length, referenceCount: refs.length,
      effect: { type:'comment', id:comment.id, before:false, after:true },
    });
    return comment;
  });
}

function deleteComment(taskId, commentId, source) {
  return change(next => {
    const task = taskIn(next, taskId, { writable:true });
    const comment = next.comments.find(item => item.taskId === taskId && item.id === commentId);
    if (!comment) fail(404, '找不到评论');
    if (comment.withdrawn) return { commentId, task };
    comment.withdrawn = true;
    recordHistory(next, task, source, 'comment_deleted', {
      commentId, effect: { type:'comment', id:commentId, before:true, after:false },
    });
    return { commentId, task };
  });
}

function reviewDecision(reviewId, decision, source) {
  if (!['accepted', 'dismissed'].includes(decision)) fail(400, '无效的审阅操作');
  return change(next => {
    const review = next.reviews.find(item => item.id === reviewId);
    if (!review) fail(404, '找不到审阅建议');
    if (review.decision !== 'pending') fail(409, '该建议已处理');
    const task = taskIn(next, review.taskId);
    if (decision === 'accepted') {
      if (task.deletedAt) fail(409, '任务已删除，请先从回收站恢复');
      if (task.revision !== review.revision || task.stage !== review.before) {
        fail(409, '建议生成后任务已有改动，请核对当前任务');
      }
      const changes = applyTaskFields(task, {
        stage: review.after,
        evidence: [task.evidence, review.evidence].filter(Boolean).join('\n'),
      });
      recordHistory(next, task, source, 'review_accepted', { changes, reviewId,
        effect: { type:'review', id:reviewId, before:'reverted', after:'accepted' } });
    } else {
      recordHistory(next, task, source, 'review_dismissed', { reviewId });
    }
    review.decision = decision;
    return review;
  });
}

async function handle(req, res) {
  if (req.headers.host !== `127.0.0.1:${port}`) fail(403, '请使用本机地址 ' + origin);
  if (req.headers.origin && req.headers.origin !== origin && req.headers.origin !== publicOrigin?.origin) fail(403, '来源地址不匹配');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Cache-Control', 'no-store');
  const url = new URL(req.url, origin);
  const path = url.pathname;
  const method = req.method;
  const asset = path.match(/^\/assets\/[a-zA-Z0-9_-]+\.(js|css|webp)$/);
  if (method === 'GET' && (path === '/' || asset)) {
    const file = path === '/' ? join(dist, 'index.html') : join(dist, path.slice(1));
    if (!existsSync(file)) fail(path === '/' ? 503 : 404, '请先运行 npm run build');
    const contentType = path === '/' ? 'text/html; charset=utf-8'
      : {css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',webp:'image/webp'}[asset[1]];
    if (path !== '/') res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(readFileSync(file));
    return;
  }
  const image = path.match(imagePath);
  if (method === 'GET' && image) {
    const file = join(imageDir, image[1]);
    if (!existsSync(file) || !board.comments.some(comment => comment.images.some(image => image.url === path))) {
      fail(404, '图片不存在');
    }
    res.writeHead(200, { 'Content-Type': imageTypes[image[2]] });
    res.end(readFileSync(file));
    return;
  }
  if (method === 'GET' && path === '/api/config') return json(res, boardConfig());
  if (method === 'POST' && path === '/api/projects') return json(res, addProject(await readBody(req)), 201);
  if (method === 'GET' && path === '/api/tasks') {
    const project = url.searchParams.get('project');
    const stage = url.searchParams.get('stage');
    const customer = url.searchParams.get('customer');
    const query = url.searchParams.get('q')?.toLowerCase();
    const archive = url.searchParams.get('archive') ?? 'active';
    const deleted = url.searchParams.get('deleted') ?? 'exclude';
    if (!['active','archived','all'].includes(archive)) fail(400, '归档筛选必须为 active、archived 或 all');
    if (!['exclude','only','all'].includes(deleted)) fail(400, '删除筛选必须为 exclude、only 或 all');
    const tasks = board.tasks.filter(task => (archive === 'all' || Boolean(task.archivedAt) === (archive === 'archived'))
      && (deleted === 'all' || Boolean(task.deletedAt) === (deleted === 'only'))
      && (!project || task.project === project)
      && (!stage || task.stage === stage) && (!customer || task.customer === customer)
      && (!query || [task.id, taskDisplay(task), task.project, task.customer, ...taskTags(task), task.description].join(' ').toLowerCase().includes(query)));
    return json(res, { tasks });
  }
  if (method === 'POST' && path === '/api/tasks/archive') {
    return json(res, setArchivedTasks(await readBody(req), sourceOf(req)));
  }
  if (method === 'POST' && path === '/api/tasks/group') {
    return json(res, moveSelectedGroup(await readBody(req), sourceOf(req)));
  }
  if (method === 'POST' && path === '/api/tasks/stage') {
    return json(res, setSelectedStages(await readBody(req), sourceOf(req)));
  }
  if (method === 'POST' && path === '/api/tasks/deletion') {
    return json(res, setSelectedDeletion(await readBody(req), sourceOf(req)));
  }
  if (method === 'POST' && path === '/api/tasks/purge') {
    const {tasks} = await readBody(req);
    return json(res, purgeSelectedTasks(tasks));
  }
  if (method === 'POST' && path === '/api/tasks') {
    const fields = taskFields(await readBody(req));
    const task = change(next => {
      const id = 'TASK-' + String(next.nextTask++).padStart(3, '0');
      const item = { id, ...fields, topic:fields.tags?.[0] ?? '', updated: new Date().toISOString(), revision: 0 };
      next.tasks.push(item);
      recordHistory(next, item, sourceOf(req), 'created');
      return item;
    });
    return json(res, { task }, 201);
  }
  if (method === 'POST' && path === '/api/tasks/history/reverse') {
    return json(res, reverseTaskAction(await readBody(req), sourceOf(req)));
  }
  const deletion = path.match(/^\/api\/tasks\/([A-Z][A-Z0-9]*-\d+)\/deletion$/);
  if (deletion && method === 'POST') {
    return json(res, setTaskDeletion(deletion[1], await readBody(req), sourceOf(req)));
  }
  const undo = path.match(/^\/api\/tasks\/([A-Z][A-Z0-9]*-\d+)\/history\/([a-f0-9-]{36})\/undo$/);
  if (undo && method === 'POST') {
    const { revision } = await readBody(req);
    return json(res, change(next => applyHistoryReversal(next, undo[1], undo[2], revision, sourceOf(req))));
  }
  const commentTarget = path.match(/^\/api\/tasks\/([A-Z][A-Z0-9]*-\d+)\/comments\/([a-f0-9-]{36})$/);
  if (commentTarget && method === 'DELETE') {
    return json(res, deleteComment(commentTarget[1], commentTarget[2], sourceOf(req)));
  }
  const target = path.match(/^\/api\/tasks\/([A-Z][A-Z0-9]*-\d+)(\/comments)?$/);
  if (target) {
    const [, id, comments] = target;
    if (!comments && method === 'GET') {
      const task = taskIn(board, id);
      const visibleComments = board.comments.filter(comment => !comment.withdrawn);
      return json(res, { task, history: taskHistory(board, task), comments: visibleComments.filter(comment => comment.taskId === id),
        mentions: visibleComments.filter(comment => comment.taskId !== id && comment.references.includes(id)).map(comment => ({
          taskId: comment.taskId, taskTitle: taskDisplay(taskIn(board, comment.taskId)), commentId: comment.id, created: comment.created,
        })) });
    }
    if (!comments && method === 'DELETE') return json(res, purgeTask(id, await readBody(req)));
    if (!comments && method === 'PATCH') {
      const input = await readBody(req);
      const result = change(next => {
        const task = taskIn(next, id, { writable:true });
        if (input.revision !== task.revision) fail(409, '任务有更新，请刷新后再修改');
        const changes = applyTaskFields(task, taskFields(input, task));
        const history = changes.length ? [recordHistory(next, task, sourceOf(req), 'updated', { changes })] : [];
        return { task, history };
      });
      return json(res, result);
    }
    if (comments && method === 'POST') {
      const comment = addComment(id, await readBody(req), sourceOf(req));
      return json(res, { comment, task:taskIn(board, id) }, 201);
    }
  }
  if (method === 'GET' && path === '/api/reviews') {
    const deleted = new Set(board.tasks.filter(task => task.deletedAt).map(task => task.id));
    return json(res, { reviews: board.reviews.filter(review => !deleted.has(review.taskId)) });
  }
  if (method === 'POST' && path === '/api/reviews') {
    const input = await readBody(req);
    const task = taskIn(board, input.taskId, { writable:true });
    const cause = field(input.cause, '建议说明', 3000, true);
    const evidence = field(input.evidence, '依据', 3000, true);
    if (!STAGES.includes(input.after) || input.after === task.stage) fail(400, '请选择不同的有效目标状态');
    const review = change(next => {
      const number = nextReviewNumber(next);
      next.nextReview = number + 1;
      const item = { id: 'RV-' + String(number).padStart(2, '0'), taskId: task.id,
        before: task.stage, after: input.after, cause, evidence, decision: 'pending', revision: task.revision };
      next.reviews.push(item);
      recordHistory(next, task, sourceOf(req), 'review_suggested', { reviewId: item.id });
      return item;
    });
    return json(res, { review }, 201);
  }
  if (method === 'PATCH' && /^\/api\/reviews\/RV-\d+$/.test(path)) {
    const { decision } = await readBody(req);
    return json(res, { review: reviewDecision(path.split('/').at(-1), decision, sourceOf(req)) });
  }
  fail(404, '找不到此地址');
}

createServer((req, res) => handle(req, res).catch(error => {
  if (!res.headersSent && !res.destroyed) json(res, { error: error.status ? error.message : '服务发生错误' }, error.status || 500);
  if (!error.status) console.error(error);
})).listen(port, '127.0.0.1', () => console.log('推进台 ' + origin));
