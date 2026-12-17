<script setup>
import { ref, computed, watch, nextTick, onMounted } from 'vue';
import { apiFetch } from '../../api';
import { QUESTION_TYPE_LABELS } from '../../composables/useAdminFormatters';
import QuestionBuilder from '../QuestionBuilder.vue';

const props = defineProps({
  isAdmin: {
    type: Boolean,
    default: false
  }
});

const emit = defineEmits(['launch-test', 'tests-updated']);

const NO_CLASS_KEY = '__NO_CLASS__';
const NO_TOPIC_KEY = '__NO_TOPIC__';
const NEW_FOLDER_OPTION = '__NEW_FOLDER__';

// Режим вкладки: 'list' | 'editor'
const testMode = ref('list');
const editingTestId = ref(null);
const loadingTestForEdit = ref(false);
const duplicatingTestId = ref(null);

// Навігація по папках
const selectedClassFolder = ref(null); // null | string
const selectedTopicFolder = ref(null); // null | string
const viewMode = ref('folders'); // 'folders' | 'flat'

// Пошук, фільтр та сортування
const searchQuery = ref('');
const authorFilter = ref('');
const sortBy = ref('default'); // 'default' | 'title_asc' | 'questions_desc' | 'assignments_desc' | 'newest'

// Керування папкою (перейменування / розформування)
const folderActionTarget = ref(null); // null | { level: 'class' | 'topic', classKey: string, topicKey?: string }
const folderRenameValue = ref('');
const folderActionBusy = ref(false);

// Масові дії
const selectedTestIds = ref([]);
const bulkClassOption = ref('');
const bulkCustomClassInput = ref('');
const bulkTopicOption = ref('');
const bulkCustomTopicInput = ref('');
const bulkBusy = ref(false);

// Поля редактора тесту
const title = ref('');
const description = ref('');
const classFolder = ref('');
const topicFolder = ref('');
const selectedClassOption = ref(''); // '' | існуюча папка | NEW_FOLDER_OPTION
const customClassInput = ref('');
const selectedTopicOption = ref(''); // '' | існуюча тема | NEW_FOLDER_OPTION
const customTopicInput = ref('');

const draftQuestions = ref([]);
const editingQuestionIdx = ref(null);
const questionBuilderRef = ref(null);
const savingTest = ref(false);
const editorError = ref('');
const listNotice = ref('');

// Список тестів
const tests = ref([]);
const loadingTests = ref(false);
const testPage = ref(1);
const testLimit = ref(200);
const testTotalPages = ref(1);
const testTotalItems = ref(0);

// Швидке переміщення тесту між папками
const movingTestId = ref(null);
const moveClassOption = ref('');
const moveCustomClassInput = ref('');
const moveTopicOption = ref('');
const moveCustomTopicInput = ref('');

const editingQuestionDraft = computed(() => {
  if (editingQuestionIdx.value === null) return null;
  return draftQuestions.value[editingQuestionIdx.value] || null;
});

function normalizeClassKey(val) {
  const clean = String(val ?? '').trim();
  return clean || NO_CLASS_KEY;
}

function normalizeTopicKey(val) {
  const clean = String(val ?? '').trim();
  return clean || NO_TOPIC_KEY;
}

function formatClassLabel(key) {
  return key === NO_CLASS_KEY ? 'Без класу' : key;
}

function formatTopicLabel(key) {
  return key === NO_TOPIC_KEY ? 'Без теми' : key;
}

const existingAuthors = computed(() => {
  const set = new Set();
  for (const t of tests.value) {
    const a = String(t.creator_name ?? '').trim();
    if (a) set.add(a);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'uk'));
});

const existingClasses = computed(() => {
  const set = new Set();
  for (const t of tests.value) {
    const c = String(t.class_folder ?? '').trim();
    if (c) set.add(c);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'uk'));
});

function getTopicsForClass(className) {
  const targetClass = String(className ?? '').trim();
  const set = new Set();
  for (const t of tests.value) {
    const c = String(t.class_folder ?? '').trim();
    const tp = String(t.topic_folder ?? '').trim();
    if (!tp) continue;
    if (!targetClass || c === targetClass) {
      set.add(tp);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'uk'));
}

const editorTopicsOptions = computed(() => getTopicsForClass(classFolder.value));
const moveTopicsOptions = computed(() => getTopicsForClass(moveClassInput.value));

// Тести після пошуку та фільтра по автору
const filteredTests = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const author = authorFilter.value.trim();

  return tests.value.filter((t) => {
    if (props.isAdmin && author && String(t.creator_name ?? '').trim() !== author) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      t.title,
      t.description,
      t.class_folder,
      t.topic_folder,
      t.creator_name
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
});

function sortTestList(list) {
  const arr = [...list];
  if (sortBy.value === 'title_asc') {
    return arr.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'uk'));
  }
  if (sortBy.value === 'questions_desc') {
    return arr.sort((a, b) => Number(b.questions_count || 0) - Number(a.questions_count || 0));
  }
  if (sortBy.value === 'assignments_desc') {
    return arr.sort((a, b) => Number(b.assignments_count || 0) - Number(a.assignments_count || 0));
  }
  if (sortBy.value === 'newest') {
    return arr.sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  }
  return arr;
}

// Синхронізація вибору класу/теми у формі редактора
function syncEditorFolderState(initialClass = '', initialTopic = '') {
  const cleanClass = String(initialClass ?? '').trim();
  const cleanTopic = String(initialTopic ?? '').trim();

  if (cleanClass && existingClasses.value.includes(cleanClass)) {
    selectedClassOption.value = cleanClass;
    customClassInput.value = '';
  } else if (cleanClass) {
    selectedClassOption.value = NEW_FOLDER_OPTION;
    customClassInput.value = cleanClass;
  } else {
    selectedClassOption.value = '';
    customClassInput.value = '';
  }

  classFolder.value = cleanClass;

  const availableTopics = getTopicsForClass(cleanClass);
  if (cleanTopic && availableTopics.includes(cleanTopic)) {
    selectedTopicOption.value = cleanTopic;
    customTopicInput.value = '';
  } else if (cleanTopic) {
    selectedTopicOption.value = NEW_FOLDER_OPTION;
    customTopicInput.value = cleanTopic;
  } else {
    selectedTopicOption.value = '';
    customTopicInput.value = '';
  }

  topicFolder.value = cleanTopic;
}

watch([selectedClassOption, customClassInput], () => {
  if (selectedClassOption.value === NEW_FOLDER_OPTION) {
    classFolder.value = customClassInput.value.trim();
  } else {
    classFolder.value = selectedClassOption.value;
  }

  const topics = getTopicsForClass(classFolder.value);
  if (
    selectedTopicOption.value &&
    selectedTopicOption.value !== NEW_FOLDER_OPTION &&
    !topics.includes(selectedTopicOption.value)
  ) {
    selectedTopicOption.value = '';
  }
});

watch([selectedTopicOption, customTopicInput], () => {
  if (selectedTopicOption.value === NEW_FOLDER_OPTION) {
    topicFolder.value = customTopicInput.value.trim();
  } else {
    topicFolder.value = selectedTopicOption.value;
  }
});

// Синхронізація вибору класу/теми у вікні переміщення тесту
const moveClassInput = computed(() => {
  if (moveClassOption.value === NEW_FOLDER_OPTION) {
    return moveCustomClassInput.value.trim();
  }
  return moveClassOption.value;
});

const moveTopicInput = computed(() => {
  if (moveTopicOption.value === NEW_FOLDER_OPTION) {
    return moveCustomTopicInput.value.trim();
  }
  return moveTopicOption.value;
});

watch([moveClassOption, moveCustomClassInput], () => {
  const topics = getTopicsForClass(moveClassInput.value);
  if (
    moveTopicOption.value &&
    moveTopicOption.value !== NEW_FOLDER_OPTION &&
    !topics.includes(moveTopicOption.value)
  ) {
    moveTopicOption.value = '';
  }
});

// Масове перенесення: обчислення класу і теми
const bulkTopicsOptions = computed(() => getTopicsForClass(bulkClassValue.value));
const bulkClassValue = computed(() => {
  if (bulkClassOption.value === NEW_FOLDER_OPTION) {
    return bulkCustomClassInput.value.trim();
  }
  return bulkClassOption.value;
});
const bulkTopicValue = computed(() => {
  if (bulkTopicOption.value === NEW_FOLDER_OPTION) {
    return bulkCustomTopicInput.value.trim();
  }
  return bulkTopicOption.value;
});

watch([bulkClassOption, bulkCustomClassInput], () => {
  const topics = getTopicsForClass(bulkClassValue.value);
  if (
    bulkTopicOption.value &&
    bulkTopicOption.value !== NEW_FOLDER_OPTION &&
    !topics.includes(bulkTopicOption.value)
  ) {
    bulkTopicOption.value = '';
  }
});

// Папки класів на верхньому рівні
const classFoldersSummary = computed(() => {
  const map = new Map();
  for (const t of filteredTests.value) {
    const key = normalizeClassKey(t.class_folder);
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: formatClassLabel(key),
        testsCount: 0,
        assignmentsCount: 0,
        topics: new Set()
      });
    }
    const entry = map.get(key);
    entry.testsCount += 1;
    entry.assignmentsCount += Number(t.assignments_count || 0);
    entry.topics.add(normalizeTopicKey(t.topic_folder));
  }

  return Array.from(map.values())
    .map((x) => ({
      key: x.key,
      label: x.label,
      testsCount: x.testsCount,
      assignmentsCount: x.assignmentsCount,
      topicsCount: x.topics.size
    }))
    .sort((a, b) => {
      if (a.key === NO_CLASS_KEY) return 1;
      if (b.key === NO_CLASS_KEY) return -1;
      return a.label.localeCompare(b.label, 'uk');
    });
});

// Папки тем усередині вибраного класу
const topicFoldersSummary = computed(() => {
  if (!selectedClassFolder.value) return [];
  const map = new Map();
  for (const t of filteredTests.value) {
    if (normalizeClassKey(t.class_folder) !== selectedClassFolder.value) continue;
    const key = normalizeTopicKey(t.topic_folder);
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: formatTopicLabel(key),
        testsCount: 0,
        assignmentsCount: 0
      });
    }
    const entry = map.get(key);
    entry.testsCount += 1;
    entry.assignmentsCount += Number(t.assignments_count || 0);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.key === NO_TOPIC_KEY) return 1;
    if (b.key === NO_TOPIC_KEY) return -1;
    return a.label.localeCompare(b.label, 'uk');
  });
});

// Тести, які відображаються у поточному рівні
const visibleTests = computed(() => {
  let base = [];
  if (viewMode.value === 'flat') {
    base = filteredTests.value;
  } else if (!selectedClassFolder.value) {
    base = [];
  } else if (!selectedTopicFolder.value) {
    base = filteredTests.value.filter(
      (t) => normalizeClassKey(t.class_folder) === selectedClassFolder.value
    );
  } else {
    base = filteredTests.value.filter(
      (t) =>
        normalizeClassKey(t.class_folder) === selectedClassFolder.value &&
        normalizeTopicKey(t.topic_folder) === selectedTopicFolder.value
    );
  }
  return sortTestList(base);
});

const allVisibleSelected = computed(() => {
  if (visibleTests.value.length === 0) return false;
  return visibleTests.value.every((t) => selectedTestIds.value.includes(t.id));
});

function toggleSelectAllVisible() {
  if (allVisibleSelected.value) {
    const visibleIds = new Set(visibleTests.value.map((t) => t.id));
    selectedTestIds.value = selectedTestIds.value.filter((id) => !visibleIds.has(id));
  } else {
    const set = new Set(selectedTestIds.value);
    for (const t of visibleTests.value) set.add(t.id);
    selectedTestIds.value = Array.from(set);
  }
}

function clearSelection() {
  selectedTestIds.value = [];
}

function openClassFolder(key) {
  viewMode.value = 'folders';
  selectedClassFolder.value = key;
  selectedTopicFolder.value = null;
  folderActionTarget.value = null;
}

function openTopicFolder(key) {
  viewMode.value = 'folders';
  selectedTopicFolder.value = key;
  folderActionTarget.value = null;
}

function goToRootFolders() {
  viewMode.value = 'folders';
  selectedClassFolder.value = null;
  selectedTopicFolder.value = null;
  folderActionTarget.value = null;
}

function goBackOneLevel() {
  folderActionTarget.value = null;
  if (viewMode.value === 'flat') {
    viewMode.value = 'folders';
    return;
  }
  if (selectedTopicFolder.value) {
    selectedTopicFolder.value = null;
  } else if (selectedClassFolder.value) {
    selectedClassFolder.value = null;
  }
}

function openRenameFolder(level, classKey, topicKey = null, e) {
  e?.stopPropagation();
  listNotice.value = '';
  folderActionTarget.value = { level, classKey, topicKey };
  if (level === 'class') {
    folderRenameValue.value = classKey === NO_CLASS_KEY ? '' : classKey;
  } else {
    folderRenameValue.value = topicKey === NO_TOPIC_KEY ? '' : topicKey;
  }
}

function cancelFolderAction() {
  folderActionTarget.value = null;
  folderRenameValue.value = '';
}

async function applyFolderRename() {
  if (!folderActionTarget.value) return;
  const { level, classKey, topicKey } = folderActionTarget.value;
  const nextName = folderRenameValue.value.trim() || null;

  const matchingTests = tests.value.filter((t) => {
    const matchClass = normalizeClassKey(t.class_folder) === classKey;
    if (!matchClass) return false;
    if (level === 'topic') {
      return normalizeTopicKey(t.topic_folder) === topicKey;
    }
    return true;
  });

  if (matchingTests.length === 0) {
    cancelFolderAction();
    return;
  }

  folderActionBusy.value = true;
  listNotice.value = '';
  try {
    for (const item of matchingTests) {
      const fullTest = await apiFetch(`/api/admin/tests/${item.id}`);
      const updatedClass = level === 'class' ? nextName : (fullTest.class_folder || null);
      const updatedTopic = level === 'topic' ? nextName : (fullTest.topic_folder || null);

      await apiFetch(`/api/admin/tests/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: fullTest.title,
          description: fullTest.description || '',
          classFolder: updatedClass,
          topicFolder: updatedTopic,
          questions: Array.isArray(fullTest.questions) ? fullTest.questions : []
        })
      });
    }

    if (level === 'class') {
      if (selectedClassFolder.value === classKey) {
        selectedClassFolder.value = nextName ? nextName : NO_CLASS_KEY;
      }
    } else if (level === 'topic') {
      if (selectedClassFolder.value === classKey && selectedTopicFolder.value === topicKey) {
        selectedTopicFolder.value = nextName ? nextName : NO_TOPIC_KEY;
      }
    }

    cancelFolderAction();
    listNotice.value = nextName
      ? `Папку оновлено на «${nextName}» (${matchingTests.length} тестів).`
      : `Папку очищено — тести перенесено без назви папки (${matchingTests.length} тестів).`;
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося оновити папку';
  } finally {
    folderActionBusy.value = false;
  }
}

async function handleBulkMove() {
  if (selectedTestIds.value.length === 0) return;
  bulkBusy.value = true;
  listNotice.value = '';
  try {
    const ids = [...selectedTestIds.value];
    for (const id of ids) {
      const fullTest = await apiFetch(`/api/admin/tests/${id}`);
      await apiFetch(`/api/admin/tests/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: fullTest.title,
          description: fullTest.description || '',
          classFolder: bulkClassValue.value || null,
          topicFolder: bulkTopicValue.value || null,
          questions: Array.isArray(fullTest.questions) ? fullTest.questions : []
        })
      });
    }
    listNotice.value = `Переміщено тестів: ${ids.length}.`;
    selectedTestIds.value = [];
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Помилка під час масового перенесення';
  } finally {
    bulkBusy.value = false;
  }
}

async function handleBulkDelete() {
  if (selectedTestIds.value.length === 0) return;
  const count = selectedTestIds.value.length;
  if (!window.confirm(`Видалити обрані тести (${count}) та всі їхні запуски?`)) {
    return;
  }
  bulkBusy.value = true;
  listNotice.value = '';
  try {
    const ids = [...selectedTestIds.value];
    for (const id of ids) {
      await apiFetch(`/api/admin/tests/${id}`, { method: 'DELETE' });
    }
    selectedTestIds.value = [];
    listNotice.value = `Видалено тестів: ${count}.`;
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Помилка під час масового видалення';
  } finally {
    bulkBusy.value = false;
  }
}

async function loadTests(targetPage = testPage.value) {
  loadingTests.value = true;
  try {
    const data = await apiFetch(`/api/admin/tests?page=${targetPage}&limit=${testLimit.value}`);
    tests.value = data.items || [];
    testPage.value = data.pagination?.page ?? targetPage;
    testTotalPages.value = data.pagination?.totalPages ?? 1;
    testTotalItems.value = data.pagination?.total ?? tests.value.length;
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося завантажити список тестів';
  } finally {
    loadingTests.value = false;
  }
}

function openCreateTestEditor() {
  listNotice.value = '';
  editorError.value = '';
  editingTestId.value = null;
  editingQuestionIdx.value = null;
  title.value = '';
  description.value = '';
  draftQuestions.value = [];

  const presetClass =
    selectedClassFolder.value && selectedClassFolder.value !== NO_CLASS_KEY
      ? selectedClassFolder.value
      : '';
  const presetTopic =
    selectedTopicFolder.value && selectedTopicFolder.value !== NO_TOPIC_KEY
      ? selectedTopicFolder.value
      : '';

  syncEditorFolderState(presetClass, presetTopic);
  testMode.value = 'editor';
}

async function openEditTestEditor(testId) {
  listNotice.value = '';
  editorError.value = '';
  editingQuestionIdx.value = null;
  loadingTestForEdit.value = true;
  try {
    const testData = await apiFetch(`/api/admin/tests/${testId}`);
    editingTestId.value = testData.id;
    title.value = testData.title || '';
    description.value = testData.description || '';
    syncEditorFolderState(testData.class_folder || '', testData.topic_folder || '');
    draftQuestions.value = Array.isArray(testData.questions) ? testData.questions : [];
    testMode.value = 'editor';
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося завантажити тест для редагування';
  } finally {
    loadingTestForEdit.value = false;
  }
}

function backToTestList() {
  testMode.value = 'list';
  editingTestId.value = null;
  editingQuestionIdx.value = null;
  editorError.value = '';
}

async function startEditingQuestion(idx) {
  editorError.value = '';
  editingQuestionIdx.value = idx;
  await nextTick();
  const el = questionBuilderRef.value?.$el || questionBuilderRef.value;
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
}

function cancelEditingQuestion() {
  editingQuestionIdx.value = null;
}

function handleSaveDraftQuestion(question) {
  editorError.value = '';
  if (editingQuestionIdx.value !== null && draftQuestions.value[editingQuestionIdx.value]) {
    const existing = draftQuestions.value[editingQuestionIdx.value];
    draftQuestions.value[editingQuestionIdx.value] = {
      ...question,
      id: existing.id || question.id || null
    };
    editingQuestionIdx.value = null;
  } else {
    draftQuestions.value.push(question);
  }
}

function removeDraftQuestion(idx) {
  editorError.value = '';
  if (editingQuestionIdx.value === idx) {
    editingQuestionIdx.value = null;
  } else if (editingQuestionIdx.value !== null && editingQuestionIdx.value > idx) {
    editingQuestionIdx.value -= 1;
  }
  draftQuestions.value.splice(idx, 1);
}

async function saveTestTemplate() {
  editorError.value = '';

  if (!title.value.trim()) {
    editorError.value = 'Вкажіть назву тесту.';
    return;
  }
  if (draftQuestions.value.length === 0) {
    editorError.value = 'Додайте хоча б одне запитання до тесту.';
    return;
  }

  savingTest.value = true;
  try {
    const cleanClass = classFolder.value.trim();
    const cleanTopic = topicFolder.value.trim();

    const payload = {
      title: title.value,
      description: description.value,
      classFolder: cleanClass || null,
      topicFolder: cleanTopic || null,
      questions: draftQuestions.value
    };

    if (editingTestId.value) {
      await apiFetch(`/api/admin/tests/${editingTestId.value}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      listNotice.value = 'Зміни до тесту збережено.';
    } else {
      await apiFetch('/api/admin/tests', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      listNotice.value = 'Новий тест створено. Тепер ви можете запустити його для класів у вкладці «Тестування».';
    }

    if (viewMode.value === 'folders') {
      selectedClassFolder.value = cleanClass ? cleanClass : NO_CLASS_KEY;
      selectedTopicFolder.value = cleanTopic ? cleanTopic : NO_TOPIC_KEY;
    }

    testMode.value = 'list';
    editingTestId.value = null;
    editingQuestionIdx.value = null;
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    editorError.value = err.message || 'Не вдалося зберегти тест';
  } finally {
    savingTest.value = false;
  }
}

function openMoveTestBox(testItem) {
  movingTestId.value = testItem.id;
  const cleanClass = String(testItem.class_folder ?? '').trim();
  const cleanTopic = String(testItem.topic_folder ?? '').trim();

  if (cleanClass && existingClasses.value.includes(cleanClass)) {
    moveClassOption.value = cleanClass;
    moveCustomClassInput.value = '';
  } else if (cleanClass) {
    moveClassOption.value = NEW_FOLDER_OPTION;
    moveCustomClassInput.value = cleanClass;
  } else {
    moveClassOption.value = '';
    moveCustomClassInput.value = '';
  }

  const availableTopics = getTopicsForClass(cleanClass);
  if (cleanTopic && availableTopics.includes(cleanTopic)) {
    moveTopicOption.value = cleanTopic;
    moveCustomTopicInput.value = '';
  } else if (cleanTopic) {
    moveTopicOption.value = NEW_FOLDER_OPTION;
    moveCustomTopicInput.value = cleanTopic;
  } else {
    moveTopicOption.value = '';
    moveCustomTopicInput.value = '';
  }
}

function cancelMoveTestBox() {
  movingTestId.value = null;
  moveClassOption.value = '';
  moveCustomClassInput.value = '';
  moveTopicOption.value = '';
  moveCustomTopicInput.value = '';
}

async function handleSaveTestFolder(testItem) {
  listNotice.value = '';
  try {
    const fullTest = await apiFetch(`/api/admin/tests/${testItem.id}`);
    await apiFetch(`/api/admin/tests/${testItem.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: fullTest.title,
        description: fullTest.description || '',
        classFolder: moveClassInput.value || null,
        topicFolder: moveTopicInput.value || null,
        questions: Array.isArray(fullTest.questions) ? fullTest.questions : []
      })
    });
    cancelMoveTestBox();
    listNotice.value = `Тест «${testItem.title}» переміщено.`;
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося перемістити тест';
  }
}

async function handleDuplicateTest(testItem) {
  listNotice.value = '';
  duplicatingTestId.value = testItem.id;
  try {
    const res = await apiFetch(`/api/admin/tests/${testItem.id}/duplicate`, {
      method: 'POST'
    });
    listNotice.value = `Створено копію тесту: «${res.title}». Тепер її можна вільно редагувати.`;
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося скопіювати тест';
  } finally {
    duplicatingTestId.value = null;
  }
}

async function handleDeleteTest(testItem) {
  listNotice.value = '';
  if (!window.confirm(`Видалити тест «${testItem.title}» та всі його видачі?`)) {
    return;
  }
  try {
    await apiFetch(`/api/admin/tests/${testItem.id}`, { method: 'DELETE' });
    selectedTestIds.value = selectedTestIds.value.filter((id) => id !== testItem.id);
    listNotice.value = 'Тест видалено.';
    await loadTests(1);
    emit('tests-updated');
  } catch (err) {
    listNotice.value = err.message || 'Не вдалося видалити тест';
  }
}

function handleLaunchClick(testItem) {
  const suggestedLabel = [testItem.class_folder, testItem.topic_folder]
    .filter(Boolean)
    .join(' — ');
  emit('launch-test', {
    testId: testItem.id,
    suggestedLabel
  });
}

defineExpose({
  testMode,
  openCreateTestEditor,
  backToTestList,
  loadTests
});

onMounted(() => {
  loadTests(1);
});
</script>

<template>
  <template v-if="testMode === 'list'">
    <section class="admin-card">
      <div class="admin-card-head">
        <div>
          <h2 class="admin-section-title">
            {{ isAdmin ? 'Каталог тестів' : 'Мої тести' }}
          </h2>
          <p class="admin-section-sub">
            Групуйте тести за папками класів і тем усередині кожного класу.
          </p>
        </div>

        <div class="admin-actions">
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="viewMode = viewMode === 'folders' ? 'flat' : 'folders'"
          >
            {{ viewMode === 'folders' ? 'Усі тести списком' : 'По папках (Клас / Тема)' }}
          </button>

          <span v-if="loadingTestForEdit" class="admin-status-note">
            Відкриття тесту...
          </span>
          <button
            type="button"
            class="admin-btn admin-btn--create"
            @click="openCreateTestEditor"
          >
            + Створити тест
          </button>
        </div>
      </div>

      <!-- Пошук, фільтр по автору та сортування -->
      <div class="admin-grid-main" style="margin-bottom: 14px;">
        <div>
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Пошук за назвою, темою або класом..."
            class="admin-input"
          />
        </div>

        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <select v-if="isAdmin" v-model="authorFilter" class="admin-select" style="flex: 1; min-width: 150px;">
            <option value="">Усі автори</option>
            <option v-for="author in existingAuthors" :key="author" :value="author">
              {{ author }}
            </option>
          </select>

          <select v-model="sortBy" class="admin-select" style="flex: 1; min-width: 160px;">
            <option value="default">Сортування: папка / дата</option>
            <option value="newest">Спочатку новіші</option>
            <option value="title_asc">Назва (А → Я)</option>
            <option value="questions_desc">Більше запитань</option>
            <option value="assignments_desc">Більше запусків</option>
          </select>
        </div>
      </div>

      <p v-if="listNotice" class="admin-notice">
        {{ listNotice }}
      </p>

      <!-- Панель масових дій -->
      <div v-if="selectedTestIds.length > 0" class="admin-inline-edit-box" style="margin-bottom: 16px;">
        <div class="admin-card-head" style="margin-bottom: 10px;">
          <strong>Обрано тестів: {{ selectedTestIds.length }}</strong>
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="clearSelection"
          >
            Зняти вибір
          </button>
        </div>

        <div class="admin-grid-main">
          <div>
            <label class="admin-label">Перенести в клас</label>
            <select v-model="bulkClassOption" class="admin-select">
              <option value="">Без класу</option>
              <option v-for="cls in existingClasses" :key="cls" :value="cls">
                {{ cls }}
              </option>
              <option :value="NEW_FOLDER_OPTION">+ Новий клас...</option>
            </select>
            <input
              v-if="bulkClassOption === NEW_FOLDER_OPTION"
              v-model="bulkCustomClassInput"
              type="text"
              placeholder="Назва нового класу"
              class="admin-input"
              style="margin-top: 8px;"
            />
          </div>

          <div>
            <label class="admin-label">Перенести в тему</label>
            <select v-model="bulkTopicOption" class="admin-select">
              <option value="">Без теми</option>
              <option v-for="tp in bulkTopicsOptions" :key="tp" :value="tp">
                {{ tp }}
              </option>
              <option :value="NEW_FOLDER_OPTION">+ Нова тема...</option>
            </select>
            <input
              v-if="bulkTopicOption === NEW_FOLDER_OPTION"
              v-model="bulkCustomTopicInput"
              type="text"
              placeholder="Назва нової теми"
              class="admin-input"
              style="margin-top: 8px;"
            />
          </div>
        </div>

        <div class="admin-actions" style="margin-top: 12px;">
          <button
            type="button"
            :disabled="bulkBusy"
            class="admin-btn admin-btn--primary"
            @click="handleBulkMove"
          >
            {{ bulkBusy ? 'Виконання...' : 'Перенести обрані' }}
          </button>
          <button
            type="button"
            :disabled="bulkBusy"
            class="admin-btn admin-btn--danger-text"
            @click="handleBulkDelete"
          >
            Видалити обрані
          </button>
        </div>
      </div>

      <!-- Хлібні крихти папок -->
      <div v-if="viewMode === 'folders'" class="admin-breadcrumbs">
        <button
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="goToRootFolders"
        >
          Усі класи
        </button>

        <template v-if="selectedClassFolder">
          <span>/</span>
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="openClassFolder(selectedClassFolder)"
          >
            {{ formatClassLabel(selectedClassFolder) }}
          </button>
        </template>

        <template v-if="selectedTopicFolder">
          <span>/</span>
          <span class="admin-code-pill">{{ formatTopicLabel(selectedTopicFolder) }}</span>
        </template>

        <button
          v-if="selectedClassFolder || selectedTopicFolder"
          type="button"
          class="admin-btn admin-btn--secondary"
          style="margin-left: auto;"
          @click="goBackOneLevel"
        >
          ← Назад
        </button>
      </div>

      <!-- Форма перейменування / очищення папки -->
      <div v-if="folderActionTarget" class="admin-inline-edit-box" style="margin-bottom: 16px;">
        <label class="admin-label">
          {{
            folderActionTarget.level === 'class'
              ? `Змінити папку класу «${formatClassLabel(folderActionTarget.classKey)}» (порожнє значення = «Без класу»):`
              : `Змінити папку теми «${formatTopicLabel(folderActionTarget.topicKey)}» (порожнє значення = «Без теми»):`
          }}
        </label>
        <div class="admin-actions" style="margin-top: 8px;">
          <input
            v-model="folderRenameValue"
            type="text"
            class="admin-input"
            style="max-width: 340px;"
            placeholder="Введіть нову назву або залиште порожнім"
          />
          <button
            type="button"
            :disabled="folderActionBusy"
            class="admin-btn admin-btn--primary"
            @click="applyFolderRename"
          >
            {{ folderActionBusy ? 'Збереження...' : 'Застосувати' }}
          </button>
          <button
            type="button"
            class="admin-btn admin-btn--secondary"
            @click="cancelFolderAction"
          >
            Скасувати
          </button>
        </div>
      </div>

      <div v-if="loadingTests" class="admin-loading">
        Завантаження тестів...
      </div>

      <div v-else-if="tests.length === 0" class="admin-empty-box">
        <p class="admin-empty-title">Тестів ще немає</p>
        <p class="admin-empty-sub">Натисніть «+ Створити тест», щоб створити тест і додати запитання.</p>
      </div>

      <template v-else>
        <!-- Рівень 1: Папки класів -->
        <div
          v-if="viewMode === 'folders' && !selectedClassFolder"
          class="admin-folder-grid"
        >
          <div
            v-for="folder in classFoldersSummary"
            :key="folder.key"
            class="admin-folder-card"
            @click="openClassFolder(folder.key)"
          >
            <div class="admin-folder-title">📁 {{ folder.label }}</div>
            <div class="admin-test-meta">
              <span>Тестів: <strong>{{ folder.testsCount }}</strong></span>
              <span>Тем: <strong>{{ folder.topicsCount }}</strong></span>
              <span>Запусків: <strong>{{ folder.assignmentsCount }}</strong></span>
            </div>
            <div class="admin-actions" style="margin-top: 10px;">
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="(e) => openRenameFolder('class', folder.key, null, e)"
              >
                Перейменувати / очистити
              </button>
            </div>
          </div>
        </div>

        <!-- Рівень 2: Усередині класу — папки тем та/або тести -->
        <template v-else-if="viewMode === 'folders' && selectedClassFolder">
          <div v-if="!selectedTopicFolder && topicFoldersSummary.length > 0" style="margin-bottom: 18px;">
            <h3 class="admin-results-title">Теми в класі «{{ formatClassLabel(selectedClassFolder) }}»</h3>
            <div class="admin-folder-grid">
              <div
                v-for="topic in topicFoldersSummary"
                :key="topic.key"
                class="admin-folder-card"
                @click="openTopicFolder(topic.key)"
              >
                <div class="admin-folder-title">📂 {{ topic.label }}</div>
                <div class="admin-test-meta">
                  <span>Тестів: <strong>{{ topic.testsCount }}</strong></span>
                  <span>Запусків: <strong>{{ topic.assignmentsCount }}</strong></span>
                </div>
                <div class="admin-actions" style="margin-top: 10px;">
                  <button
                    type="button"
                    class="admin-btn admin-btn--secondary"
                    @click="(e) => openRenameFolder('topic', selectedClassFolder, topic.key, e)"
                  >
                    Перейменувати / очистити
                  </button>
                </div>
              </div>
            </div>
          </div>

          <h3 class="admin-results-title">
            {{
              selectedTopicFolder
                ? `Тести теми «${formatTopicLabel(selectedTopicFolder)}»`
                : `Усі тести класу «${formatClassLabel(selectedClassFolder)}»`
            }}
          </h3>
        </template>

        <!-- Вибір усіх видимих тестів -->
        <div v-if="visibleTests.length > 0" class="admin-actions" style="margin-bottom: 10px;">
          <label class="admin-case-label">
            <input
              type="checkbox"
              :checked="allVisibleSelected"
              @change="toggleSelectAllVisible"
            />
            <span>Обрати всі на поточному рівні ({{ visibleTests.length }})</span>
          </label>
        </div>

        <!-- Список тестів -->
        <div v-if="visibleTests.length > 0" class="admin-test-list">
          <div v-for="t in visibleTests" :key="t.id" class="admin-test-item">
            <div class="admin-test-info">
              <div class="admin-test-title-row">
                <input
                  v-model="selectedTestIds"
                  type="checkbox"
                  :value="t.id"
                />
                <span class="admin-test-title">{{ t.title }}</span>
                <span class="admin-code-pill">Запусків: {{ t.assignments_count }}</span>
                <span v-if="t.class_folder" class="admin-type-badge">{{ t.class_folder }}</span>
                <span v-if="t.topic_folder" class="admin-type-badge">{{ t.topic_folder }}</span>
              </div>

              <div class="admin-test-meta">
                <span>Запитань: <strong>{{ t.questions_count }}</strong></span>
                <span v-if="t.description">{{ t.description }}</span>
                <span v-if="isAdmin && t.creator_name">Автор: <strong>{{ t.creator_name }}</strong></span>
              </div>

              <div v-if="movingTestId === t.id" class="admin-inline-edit-box">
                <div class="admin-grid-main">
                  <div>
                    <label class="admin-label">Папка класу</label>
                    <select v-model="moveClassOption" class="admin-select">
                      <option value="">Без класу</option>
                      <option v-for="cls in existingClasses" :key="cls" :value="cls">
                        {{ cls }}
                      </option>
                      <option :value="NEW_FOLDER_OPTION">+ Новий клас...</option>
                    </select>
                    <input
                      v-if="moveClassOption === NEW_FOLDER_OPTION"
                      v-model="moveCustomClassInput"
                      type="text"
                      placeholder="Введіть назву нового класу (напр. 8 клас)"
                      class="admin-input"
                      style="margin-top: 8px;"
                    />
                  </div>

                  <div>
                    <label class="admin-label">Папка теми в класі</label>
                    <select v-model="moveTopicOption" class="admin-select">
                      <option value="">Без теми</option>
                      <option v-for="tp in moveTopicsOptions" :key="tp" :value="tp">
                        {{ tp }}
                      </option>
                      <option :value="NEW_FOLDER_OPTION">+ Нова тема...</option>
                    </select>
                    <input
                      v-if="moveTopicOption === NEW_FOLDER_OPTION"
                      v-model="moveCustomTopicInput"
                      type="text"
                      placeholder="Введіть назву нової теми"
                      class="admin-input"
                      style="margin-top: 8px;"
                    />
                  </div>
                </div>

                <div class="admin-actions" style="margin-top: 10px;">
                  <button
                    type="button"
                    class="admin-btn admin-btn--primary"
                    @click="handleSaveTestFolder(t)"
                  >
                    Зберегти папку
                  </button>
                  <button
                    type="button"
                    class="admin-btn admin-btn--secondary"
                    @click="cancelMoveTestBox"
                  >
                    Скасувати
                  </button>
                </div>
              </div>
            </div>

            <div class="admin-actions">
              <button
                type="button"
                class="admin-btn admin-btn--create"
                @click="handleLaunchClick(t)"
              >
                Запустити для класу
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="openMoveTestBox(t)"
              >
                Папка
              </button>
              <button
                type="button"
                :disabled="duplicatingTestId === t.id"
                class="admin-btn admin-btn--secondary"
                @click="handleDuplicateTest(t)"
              >
                {{ duplicatingTestId === t.id ? 'Копіювання...' : 'Копіювати' }}
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--secondary"
                @click="openEditTestEditor(t.id)"
              >
                Редагувати
              </button>
              <button
                type="button"
                class="admin-btn admin-btn--danger-text"
                @click="handleDeleteTest(t)"
              >
                Видалити
              </button>
            </div>
          </div>
        </div>
      </template>
    </section>
  </template>

  <section v-else class="admin-shell">
    <!-- 1. Блок редагування / створення тесту -->
    <div class="admin-card">
      <div class="admin-card-head">
        <div>
          <span class="admin-badge">
            {{ editingTestId ? 'Редагування тесту' : 'Новий тест' }}
          </span>
          <h2 class="admin-section-title admin-section-sub">
            {{ editingTestId ? `Редагування тесту #${editingTestId}` : 'Назва, папка та опис тесту' }}
          </h2>
        </div>

        <button
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="backToTestList"
        >
          ← До списку тестів
        </button>
      </div>

      <div class="admin-form-stack">
        <div class="admin-grid-main">
          <div>
            <label class="admin-label">Клас (папка верхнього рівня)</label>
            <select v-model="selectedClassOption" class="admin-select">
              <option value="">Без класу</option>
              <option v-for="cls in existingClasses" :key="cls" :value="cls">
                {{ cls }}
              </option>
              <option :value="NEW_FOLDER_OPTION">+ Новий клас...</option>
            </select>
            <input
              v-if="selectedClassOption === NEW_FOLDER_OPTION"
              v-model="customClassInput"
              type="text"
              placeholder="Напр. 7 клас або 8 клас"
              class="admin-input"
              style="margin-top: 8px;"
            />
          </div>

          <div>
            <label class="admin-label">Тема (підпапка в класі)</label>
            <select v-model="selectedTopicOption" class="admin-select">
              <option value="">Без теми</option>
              <option v-for="tp in editorTopicsOptions" :key="tp" :value="tp">
                {{ tp }}
              </option>
              <option :value="NEW_FOLDER_OPTION">+ Нова тема...</option>
            </select>
            <input
              v-if="selectedTopicOption === NEW_FOLDER_OPTION"
              v-model="customTopicInput"
              type="text"
              placeholder="Напр. Цикли або Табличні процесори"
              class="admin-input"
              style="margin-top: 8px;"
            />
          </div>
        </div>

        <div>
          <label class="admin-label">Назва тесту</label>
          <input
            v-model="title"
            type="text"
            placeholder="Напр. Контрольна робота з інформатики"
            class="admin-input"
          />
        </div>

        <div>
          <label class="admin-label">Опис або інструкція для учнів</label>
          <textarea
            v-model="description"
            rows="2"
            placeholder="Короткий опис роботи..."
            class="admin-textarea"
          />
        </div>
      </div>
    </div>

    <!-- 2. Кнопки зберегти / скасувати -->
    <div class="admin-card">
      <p v-if="editorError" class="admin-error" style="margin-bottom: 12px;">
        {{ editorError }}
      </p>

      <div class="admin-footer-bar" style="margin-top: 0;">
        <button
          type="button"
          class="admin-btn admin-btn--secondary"
          @click="backToTestList"
        >
          Скасувати
        </button>

        <button
          type="button"
          :disabled="savingTest"
          class="admin-btn admin-btn--primary"
          @click="saveTestTemplate"
        >
          {{ savingTest ? 'Збереження...' : (editingTestId ? 'Зберегти зміни' : 'Зберегти тест') }}
        </button>
      </div>
    </div>

    <!-- 3. Створення / редагування запитання -->
    <QuestionBuilder
      ref="questionBuilderRef"
      :edit-question="editingQuestionDraft"
      @save-question="handleSaveDraftQuestion"
      @add-question="handleSaveDraftQuestion"
      @cancel-edit="cancelEditingQuestion"
    />

    <!-- 4. Запитання у тесті -->
    <div v-if="draftQuestions.length > 0" class="admin-card">
      <h3 class="admin-results-title">
        Запитання у тесті ({{ draftQuestions.length }})
      </h3>

      <div class="admin-test-list">
        <div
          v-for="(q, idx) in draftQuestions"
          :key="q.id || `draft-${idx}`"
          class="admin-draft-row"
        >
          <div class="admin-draft-left">
            <span class="admin-draft-num">{{ idx + 1 }}</span>
            <span class="admin-type-badge">
              {{ QUESTION_TYPE_LABELS[q.questionType] || q.questionType }}
            </span>
            <span class="admin-draft-title">{{ q.questionText }}</span>
            <span class="admin-draft-points">({{ q.points }} б.)</span>
          </div>

          <div class="admin-actions">
            <button
              type="button"
              class="admin-btn admin-btn--secondary"
              @click="startEditingQuestion(idx)"
            >
              Редагувати
            </button>
            <button
              type="button"
              class="admin-btn admin-btn--danger-text"
              @click="removeDraftQuestion(idx)"
            >
              Видалити
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>