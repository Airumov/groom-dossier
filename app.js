import {
  getAllDogs,
  saveDog,
  deleteDogAndVisits,
  getAllVisits,
  saveVisit,
  deleteVisit,
  getSetting,
  setSetting,
  exportAllData,
  importAllData,
  clearAllData
} from './db.js';

const DEFAULT_BEHAVIOR_TAGS = [
  { label: 'Кусается', type: 'danger' },
  { label: 'Нужен намордник', type: 'danger' },
  { label: 'Агрессия к собакам', type: 'danger' },
  { label: 'Боится фена', type: 'warn' },
  { label: 'Боится когтереза', type: 'warn' },
  { label: 'Не любит воду', type: 'warn' },
  { label: 'Тревожный / дрожит', type: 'warn' },
  { label: 'Вырывается на столе', type: 'warn' },
  { label: 'Спокойный', type: 'good' },
  { label: 'Любит лакомства', type: 'good' }
];

const DEFAULT_PROCEDURES = [
  'Комплекс',
  'Гигиена',
  'Стрижка',
  'Вычес / Экспресс-линька',
  'Тримминг',
  'Купание и сушка',
  'Когти',
  'Уши / Глаза',
  'Разбор колтунов'
];

// Максимум фотографий на один визит
const MAX_VISIT_PHOTOS = 10;

// Предупреждения по собаке (важное для безопасности и здоровья)
const DOG_WARNINGS = [
  { label: 'Кусается', type: 'danger' },
  { label: 'Огрызается', type: 'warn' },
  { label: 'Боится фена', type: 'warn' },
  { label: 'Боится воды', type: 'warn' },
  { label: 'Не даёт стричь когти', type: 'warn' },
  { label: 'Аллергия', type: 'danger' },
  { label: 'Принимает лекарства', type: 'warn' },
  { label: 'Хроническая болезнь', type: 'danger' },
  { label: 'Беременная сука', type: 'warn' }
];

function getWarningType(label) {
  const found = DOG_WARNINGS.find((w) => w.label === label);
  return found ? found.type : 'warn';
}

const state = {
  dogs: [],
  visits: [],
  customTags: [],
  customProcedures: [],
  activeTab: 'dogs',
  searchQuery: '',
  visitsSearchQuery: '',
  activeFilter: 'all',
  currentDossierDogId: null,
  draftPhoto: null,
  draftVisitPhotos: [],
  selectedTags: [],
  selectedProcedures: [],
  selectedWarnings: [],
  statsPeriod: 'month',
  scheduleDays: {},
  scheduleView: 'schedule',
  scheduleDate: null,
  slotDraft: null,
  bindSlot: null,
  slotBindAfterCreate: null
};

const $ = (id) => document.getElementById(id);

// Utilities
function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

function addWeeksISO(dateStr, weeks) {
  if (!dateStr || !weeks) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + Number(weeks) * 7);
  return localISO(d);
}

function diffDaysFromToday(dateStr) {
  if (!dateStr) return null;
  const today = new Date(`${todayISO()}T00:00:00`);
  const target = new Date(`${dateStr}T00:00:00`);
  return Math.round((target - today) / 86400000);
}

function formatDateRu(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}.${m}.${y}`;
}

function formatMoney(num) {
  return `${Number(num || 0).toLocaleString('ru-RU')} ₽`;
}

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return '7' + digits.slice(1);
  }
  return digits;
}

function matchesPhoneQuery(phone, rawQuery) {
  const qDigits = String(rawQuery || '').replace(/\D/g, '');
  if (!qDigits) return false;
  const rawDigits = String(phone || '').replace(/\D/g, '');
  const normPhone = normalizePhoneDigits(phone);
  const altQuery = qDigits.startsWith('8') ? '7' + qDigits.slice(1) : qDigits;
  return (
    rawDigits.includes(qDigits) ||
    normPhone.includes(qDigits) ||
    normPhone.includes(altQuery)
  );
}

function matchesDogSearch(dog, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;
  if (matchesPhoneQuery(dog.ownerPhone, q)) return true;
  const dogVisits = state.visits.filter((v) => v.dogId === dog.id);
  const haystack = [
    dog.name,
    dog.breed,
    dog.ownerName,
    dog.ownerPhone,
    dog.ownerMessenger,
    dog.behaviorNotes,
    dog.groomingPrefs,
    ...(dog.behaviorTags || []),
    ...dogVisits.flatMap((v) => [...(v.procedures || []), v.notes || ''])
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add('hidden'), 2600);
}

function getTagType(label) {
  const found = DEFAULT_BEHAVIOR_TAGS.find((t) => t.label === label);
  return found ? found.type : 'neutral';
}

function getDueBadge(nextVisitDate) {
  const diff = diffDaysFromToday(nextVisitDate);
  if (diff === null) return null;
  if (diff < 0) {
    return { text: `Просрочен на ${Math.abs(diff)} дн.`, cls: 'overdue', urgent: true };
  }
  if (diff === 0) {
    return { text: 'Сегодня!', cls: 'overdue', urgent: true };
  }
  if (diff <= 7) {
    return { text: `Через ${diff} дн.`, cls: 'soon', urgent: true };
  }
  return { text: formatDateRu(nextVisitDate), cls: 'ok', urgent: false };
}

// Эффективная дата следующего визита: явная дата, иначе расчёт от последнего визита
function getEffectiveNextVisit(dog) {
  if (dog?.nextVisitDate) return dog.nextVisitDate;
  const lastVisit = state.visits.find((v) => v.dogId === dog.id); // visits отсортированы по дате убыв.
  if (!lastVisit?.date) return null;
  const weeks = Number(dog.visitIntervalWeeks) > 0 ? Number(dog.visitIntervalWeeks) : 4;
  return addWeeksISO(lastVisit.date, weeks);
}

function getDueInfoForDog(dog) {
  return getDueBadge(getEffectiveNextVisit(dog));
}

// Динамический возраст: если известна дата рождения — считаем от неё,
// иначе показываем сохранённую текстовую запись (совместимость со старыми карточками).
function formatAgeFromBirth(birthDateStr) {
  const birth = new Date(`${birthDateStr}T00:00:00`);
  if (isNaN(birth)) return '';
  const now = new Date();
  let months = (now.getFullYear() - birth.getFullYear()) * 12 + (now.getMonth() - birth.getMonth());
  if (now.getDate() < birth.getDate()) months--;
  months = Math.max(0, months);
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return rest === 0 ? 'меньше месяца' : `${rest} ${pluralize(rest, 'месяц', 'месяца', 'месяцев')}`;
  if (rest === 0) return `${years} ${pluralize(years, 'год', 'года', 'лет')}`;
  return `${years} ${pluralize(years, 'год', 'года', 'лет')} ${rest} мес.`;
}

function getDogAgeDisplay(dog) {
  if (dog?.birthDate) return formatAgeFromBirth(dog.birthDate);
  return dog?.age || '';
}

function birthDateMonthsAgo(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return localISO(d);
}

function compressImage(file, maxSize = 720, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          if (width > height) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          } else {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Data Loading
async function loadAll() {
  const [dogs, visits, customTags, customProcs] = await Promise.all([
    getAllDogs(),
    getAllVisits(),
    getSetting('customBehaviorTags', []),
    getSetting('customProcedures', [])
  ]);
  state.dogs = dogs.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  state.visits = visits.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  state.customTags = Array.isArray(customTags) ? customTags : [];
  state.customProcedures = Array.isArray(customProcs) ? customProcs : [];
  const schedule = await getSetting('scheduleDays', {});
  state.scheduleDays = schedule && typeof schedule === 'object' ? schedule : {};
  normalizeScheduleSlots();
  if (!state.scheduleDate) state.scheduleDate = todayISO();
  renderAll();
}

function renderAll() {
  updateHeader();
  updateRemindersBadge();
  updateBackupBanner();
  renderDogsList();
  renderRemindersTab();
  renderScheduleView();
  renderStatsTab();
  renderSettingsTab();
  if (state.currentDossierDogId && !$('dossierModal').classList.contains('hidden')) {
    renderDossier(state.currentDossierDogId);
  }
}

function updateHeader() {
  const titles = {
    dogs: ['Питомцы', `${state.dogs.length} ${pluralize(state.dogs.length, 'карточка', 'карточки', 'карточек')}`],
    reminders: ['Визиты и план', 'Напоминания о груминге'],
    stats: ['Доход и статистика', 'Учёт процедур'],
    settings: ['Резервная копия', 'Хранение данных на устройстве']
  };
  const [title, sub] = titles[state.activeTab] || titles.dogs;
  $('headerTitle').textContent = title;
  $('headerSubtitle').textContent = sub;
}

function pluralize(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// --- Умные напоминания о резервной копии (состояние в localStorage, схема IndexedDB не меняется) ---
const BACKUP_DAYS_LIMIT = 14;
const BACKUP_CHANGES_LIMIT = 10;

function getBackupState() {
  try {
    return {
      lastBackupAt: Number(localStorage.getItem('groomLastBackupAt') || 0),
      changesSinceBackup: Number(localStorage.getItem('groomChangesSinceBackup') || 0),
      snoozedUntil: Number(localStorage.getItem('groomBackupSnoozedUntil') || 0)
    };
  } catch (err) {
    return { lastBackupAt: 0, changesSinceBackup: 0, snoozedUntil: 0 };
  }
}

function markBackupDone() {
  try {
    localStorage.setItem('groomLastBackupAt', String(Date.now()));
    localStorage.setItem('groomChangesSinceBackup', '0');
    localStorage.removeItem('groomBackupSnoozedUntil');
  } catch (err) {}
}

function bumpBackupChanges(step = 1) {
  try {
    const cur = Number(localStorage.getItem('groomChangesSinceBackup') || 0);
    localStorage.setItem('groomChangesSinceBackup', String(cur + step));
  } catch (err) {}
}

function formatDateTimeRu(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()} в ${hh}:${mi}`;
}

// --- Напоминание клиенту: текст + .ics-файл следующего визита ---
function buildReminderMessage(dog) {
  const ownerPart = dog.ownerName ? `${dog.ownerName}, ` : '';
  const namePart = dog.name || 'питомца';
  const lastVisit = state.visits
    .filter((v) => v.dogId === dog.id)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const lastPart = lastVisit ? ` Последний визит: ${formatDateRu(lastVisit.date)}.` : '';
  const nextPart = dog.nextVisitDate ? ` Предлагаемая дата: ${formatDateRu(dog.nextVisitDate)}.` : '';
  return `${ownerPart}пора записать ${namePart} на груминг 🐾${lastPart}${nextPart} Напишите, какое время удобно, — подберём.`;
}

function icsEscape(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function buildVisitIcs(dog, dateISO) {
  const stamp = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AirGroom//RU',
    'BEGIN:VEVENT',
    `UID:groom-${dog.id}-${dateISO}@airgroom`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dateISO.replace(/-/g, '')}`,
    `SUMMARY:${icsEscape(`Груминг: ${dog.name}`)}`,
    `DESCRIPTION:${icsEscape(
      `Напоминание о груминге. Хозяин: ${dog.ownerName || '-'}${dog.ownerPhone ? `, тел. ${dog.ownerPhone}` : ''}`
    )}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.join('\r\n');
}

// Поделиться напоминанием: сначала пытаемся отправить .ics + текст через
// системный лист (там доступен и МАКС, если он умеет принимать файлы),
// иначе — только текст, иначе — копируем в буфер обмена.
async function shareReminder(dog) {
  const message = buildReminderMessage(dog);
  const nextDate = dog.nextVisitDate || getEffectiveNextVisit(dog);
  try {
    if (navigator.canShare && nextDate) {
      const safeName = String(dog.name || 'dog').replace(/\s+/g, '_');
      const icsBlob = new Blob([buildVisitIcs(dog, nextDate)], { type: 'text/calendar' });
      const file = new File([icsBlob], `grooming-${safeName}-${nextDate}.ics`, { type: 'text/calendar' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: message, title: 'Груминг' });
        return;
      }
    }
    if (navigator.share) {
      await navigator.share({ text: message, title: 'Груминг' });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return; // пользователь закрыл лист
  }
  const copied = await copyTextToClipboard(message);
  if (copied) showToast('Текст напоминания скопирован');
  else showToast(message);
}

async function copyTextToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

// В МАКС нет ссылки на чат по номеру (только max.ru/u/… из приложения), а
// web.max.ru требует входа. Поэтому просто копируем номер клиента: его вставляют
// в поиск «Чаты» → «Найти по номеру», и чат открывается без сохранения контакта.
async function openMaxContact(dog) {
  const phone = normalizePhoneDigits(dog.ownerPhone);
  const copied = phone ? await copyTextToClipboard(`+${phone}`) : false;
  showToast(
    copied
      ? 'Номер скопирован. В МАКС: «Чаты» → «Найти по номеру»'
      : `Номер клиента: +${phone}`
  );
}

function updateRemindersBadge() {
  const urgentCount = state.dogs.filter((d) => {
    const b = getDueInfoForDog(d);
    return b && b.urgent;
  }).length;
  const badge = $('remindersBadge');
  if (urgentCount > 0) {
    badge.textContent = urgentCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// Dogs List & Search
function getFilteredDogs() {
  return state.dogs.filter((dog) => {
    if (state.activeFilter === 'attention') {
      const hasWarn = (dog.behaviorTags || []).some((t) => {
        const type = getTagType(t);
        return type === 'danger' || type === 'warn';
      });
      if (!hasWarn && !dog.behaviorNotes) return false;
    } else if (state.activeFilter === 'due') {
      const b = getDueInfoForDog(dog);
      if (!b || !b.urgent) return false;
    }

    return matchesDogSearch(dog, state.searchQuery);
  });
}

function renderDogsList() {
  const list = $('dogsList');
  const empty = $('dogsEmpty');
  const filtered = getFilteredDogs();

  if (state.dogs.length === 0) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">🔍</div>
        <h2 class="empty-title">Ничего не найдено</h2>
        <p class="empty-text">Попробуйте изменить запрос или сбросить фильтр.</p>
      </div>`;
    return;
  }

  list.innerHTML = filtered
    .map((dog) => {
      const due = getDueBadge(dog.nextVisitDate);
      const tagsHtml = (dog.behaviorTags || [])
        .slice(0, 4)
        .map((t) => `<span class="tag tag-${getTagType(t)}">${escapeHtml(t)}</span>`)
        .join('');
      const extraTags = (dog.behaviorTags || []).length > 4 ? `<span class="tag">+${dog.behaviorTags.length - 4}</span>` : '';
      const dogVisits = state.visits.filter((v) => v.dogId === dog.id);
      const lastVisit = dogVisits[0];

      return `
        <article class="dog-card" data-dog-id="${dog.id}">
          ${
            dog.photo
              ? `<img class="dog-avatar" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
              : `<div class="dog-avatar" aria-hidden="true">🐕</div>`
          }
          <div class="dog-card-body">
            <div class="dog-card-top">
              <h3 class="dog-name">${escapeHtml(dog.name)}${dog.warnings?.length ? ` <span class="warn-badge" title="Есть предупреждения">⚠️</span>` : ''}</h3>
              ${due ? `<span class="due-pill ${due.cls}">${escapeHtml(due.text)}</span>` : ''}
            </div>
            <div class="dog-breed">${escapeHtml(dog.breed || 'Порода не указана')}${dog.weight ? ` • ${escapeHtml(dog.weight)} кг` : ''}</div>
            ${
              dog.ownerName || dog.ownerPhone
                ? `<div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || '')} ${dog.ownerPhone ? `• ${escapeHtml(dog.ownerPhone)}` : ''}</div>`
                : ''
            }
            ${
              dogVisits.length
                ? `<div class="dog-visit-summary">📅 Визитов: ${dogVisits.length} • последний ${formatDateRu(lastVisit.date)}</div>`
                : ''
            }
            ${tagsHtml ? `<div class="tags-row">${tagsHtml}${extraTags}</div>` : ''}
          </div>
        </article>`;
    })
    .join('');

  list.querySelectorAll('.dog-card').forEach((card) => {
    card.addEventListener('click', () => openDossier(card.dataset.dogId));
  });
}

// Плашка-напоминание о резервной копии на вкладке «Питомцы»
function updateBackupBanner() {
  const el = $('backupBanner');
  if (!el) return;
  const st = getBackupState();
  const now = Date.now();
  const daysSince = st.lastBackupAt ? Math.floor((now - st.lastBackupAt) / 86400000) : null;
  const neverDone = !st.lastBackupAt && state.dogs.length > 0;
  const tooOld = st.lastBackupAt && daysSince > BACKUP_DAYS_LIMIT;
  const tooMany = st.changesSinceBackup >= BACKUP_CHANGES_LIMIT;
  const snoozed = st.snoozedUntil > now;

  let reason = '';
  if (tooOld) reason = `Давно не делали резервную копию (${daysSince} дн.)`;
  else if (neverDone) reason = 'Резервную копию ещё не делали';
  else if (tooMany) {
    reason = `Накопилось ${st.changesSinceBackup} ${pluralize(st.changesSinceBackup, 'изменение', 'изменения', 'изменений')} без бэкапа`;
  }

  if (!reason || snoozed) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="backup-banner-text">💾 ${escapeHtml(reason)}</div>
    <div class="backup-banner-actions">
      <button id="bannerBackupBtn" class="btn btn-primary btn-sm" type="button">Сохранить копию</button>
      <button id="bannerLaterBtn" class="btn btn-secondary btn-sm" type="button">Позже</button>
    </div>`;

  $('bannerBackupBtn').addEventListener('click', () => {
    exportBackupToFile();
  });
  $('bannerLaterBtn').addEventListener('click', () => {
    try {
      localStorage.setItem('groomBackupSnoozedUntil', String(Date.now() + 24 * 3600 * 1000));
    } catch (err) {}
    el.classList.add('hidden');
  });
}

// Dossier Detail Modal
function openDossier(dogId) {
  state.currentDossierDogId = dogId;
  renderDossier(dogId);
  openLayer('dossierModal');
}

function renderDossier(dogId) {
  const dog = state.dogs.find((d) => d.id === dogId);
  if (!dog) {
    $('dossierModal').classList.add('hidden');
    return;
  }

  const dogVisits = state.visits.filter((v) => v.dogId === dogId);
  const totalSpent = dogVisits.reduce((sum, v) => sum + Number(v.price || 0), 0);
  const due = getDueInfoForDog(dog);

  const phoneDigits = normalizePhoneDigits(dog.ownerPhone);
  const tgHandle = (dog.ownerMessenger || '').trim().replace(/^@/, '');
  const reminderText = buildReminderMessage(dog);

  const tagsHtml = (dog.behaviorTags || []).length
    ? dog.behaviorTags.map((t) => `<span class="tag tag-${getTagType(t)}">${escapeHtml(t)}</span>`).join('')
    : '<span class="dog-breed">Теги не выбраны</span>';

  const metaParts = [dog.breed, getDogAgeDisplay(dog), dog.weight ? `${dog.weight} кг` : '', dog.gender].filter(Boolean);

  $('dossierBody').innerHTML = `
    <div class="dossier-hero">
      ${
        dog.photo
          ? `<img id="dossierPhotoImg" class="dossier-photo" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
          : `<div class="dossier-photo">🐕</div>`
      }
      <div>
        <h2 class="dossier-title">${escapeHtml(dog.name)}</h2>
        <div class="dossier-meta">${escapeHtml(metaParts.join(' • ') || 'Детали не указаны')}</div>
        ${due ? `<span class="due-pill ${due.cls}">След. визит: ${escapeHtml(due.text)}</span>` : ''}
      </div>
    </div>

    ${
      dog.warnings && dog.warnings.length
        ? `<div class="warning-banner">
            <div class="warning-banner-title">⚠️ Внимание</div>
            <div class="warning-tags">${dog.warnings
              .map((w) => `<span class="tag tag-${getWarningType(w)}">${escapeHtml(w)}</span>`)
              .join('')}</div>
          </div>`
        : ''
    }

    <div class="dossier-card">
      <div class="dossier-card-title">
        <span>Поведение и особенности</span>
      </div>
      <div class="tags-row">${tagsHtml}</div>
      ${dog.behaviorNotes ? `<p class="info-text" style="margin-top:10px">${escapeHtml(dog.behaviorNotes)}</p>` : ''}
    </div>

    ${
      dog.groomingPrefs
        ? `<div class="dossier-card">
            <div class="dossier-card-title"><span>Стрижка и косметика</span></div>
            <p class="info-text">${escapeHtml(dog.groomingPrefs)}</p>
          </div>`
        : ''
    }

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Контакты хозяина</span></div>
      <p class="info-text"><strong>${escapeHtml(dog.ownerName || 'Имя не указано')}</strong></p>
      ${dog.ownerPhone ? `<p class="info-text" style="margin-top:4px">${escapeHtml(dog.ownerPhone)}</p>` : ''}
      ${dog.ownerMessenger ? `<p class="info-text" style="margin-top:2px;color:var(--text-muted)">${escapeHtml(dog.ownerMessenger)}</p>` : ''}
      <div class="contact-actions">
        ${phoneDigits ? `<a class="contact-btn call" href="tel:+${phoneDigits}">📞 Позвонить</a>` : ''}
        ${phoneDigits ? `<a class="contact-btn" href="https://wa.me/${phoneDigits}${reminderText ? `?text=${encodeURIComponent(reminderText)}` : ''}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
        ${tgHandle ? `<a class="contact-btn" href="https://t.me/${encodeURIComponent(tgHandle)}${reminderText ? `?text=${encodeURIComponent(reminderText)}` : ''}" target="_blank" rel="noopener">✈️ Telegram</a>` : ''}
        ${phoneDigits ? `<button type="button" class="contact-btn" id="maxContactBtn">✉️ МАКС</button>` : ''}
        <button type="button" class="contact-btn" id="remindClientBtn">📅 Напомнить</button>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title">
        <span>История визитов (${dogVisits.length}) • ${formatMoney(totalSpent)}</span>
        <button id="addVisitFromDossierBtn" class="btn btn-primary btn-sm" type="button">+ Визит</button>
      </div>
      ${
        dogVisits.length === 0
          ? `<p class="dog-breed">Визитов пока нет. Нажмите «+ Визит», чтобы записать первый груминг.</p>`
          : dogVisits
              .map(
                (v) => `
              <div class="visit-item">
                <div class="visit-top">
                  <span>${formatDateRu(v.date)}</span>
                  <div>
                    <span class="visit-price">${v.price ? formatMoney(v.price) : '—'}</span>
                    <button class="visit-edit" data-visit-id="${v.id}" type="button" title="Редактировать визит">✏️</button>
                    <button class="visit-del" data-visit-id="${v.id}" type="button" title="Удалить визит">🗑</button>
                  </div>
                </div>
                ${v.procedures && v.procedures.length ? `<div class="visit-procs">${escapeHtml(v.procedures.join(', '))}</div>` : ''}
                ${v.notes ? `<div class="visit-notes">${escapeHtml(v.notes)}</div>` : ''}
                ${
                  v.photos && v.photos.length
                    ? `<div class="visit-gallery">${v.photos
                        .map((src, idx) => `<img class="visit-gallery-img" src="${src}" data-visit-id="${v.id}" data-photo-idx="${idx}" alt="Фото визита ${idx + 1}">`)
                        .join('')}</div>`
                    : ''
                }
              </div>`
              )
              .join('')
      }
    </div>
  `;

  const photoImg = $('dossierPhotoImg');
  if (photoImg) {
    photoImg.addEventListener('click', () => {
      openLightbox([dog.photo], 0);
    });
  }

  $('dossierBody').querySelectorAll('.visit-gallery-img').forEach((img) => {
    img.addEventListener('click', () => {
      const visit = dogVisits.find((v) => v.id === img.dataset.visitId);
      const idx = Number(img.dataset.photoIdx || 0);
      if (visit?.photos?.length) {
        openLightbox(visit.photos, idx);
      }
    });
  });

  $('addVisitFromDossierBtn').addEventListener('click', () => openVisitForm(dog.id));

  const maxBtn = $('maxContactBtn');
  if (maxBtn) maxBtn.addEventListener('click', () => openMaxContact(dog));

  const remindBtn = $('remindClientBtn');
  if (remindBtn) remindBtn.addEventListener('click', () => shareReminder(dog));

  $('dossierBody').querySelectorAll('.visit-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const visit = state.visits.find((v) => v.id === btn.dataset.visitId);
      if (visit) openVisitForm(dog.id, visit);
    });
  });

  $('dossierBody').querySelectorAll('.visit-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!(await confirmAsync('Удалить этот визит из истории?'))) return;
      await deleteVisit(btn.dataset.visitId);
      showToast('Визит удалён');
      await loadAll();
    });
  });
}

// Add / Edit Dog Modal
function renderBehaviorPicker() {
  // Все теги: пресеты, сохранённые кастомные и все выбранные у карточки —
  // чтобы кастомные теги не пропадали при рендере и не терялись при сохранении.
  const allLabels = [
    ...DEFAULT_BEHAVIOR_TAGS.map((t) => t.label),
    ...state.customTags,
    ...state.selectedTags
  ].filter((label, idx, arr) => label && arr.indexOf(label) === idx);
  $('behaviorTagsPicker').innerHTML = allLabels
    .map((label) => {
      const selected = state.selectedTags.includes(label);
      const type = getTagType(label);
      const isCustom = !DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === label);
      return `<span class="chip-wrap"><button type="button" class="pick-chip ${selected ? `selected type-${type}` : ''}" data-tag="${escapeHtml(label)}">${escapeHtml(label)}</button>${isCustom ? `<button type="button" class="chip-delete-btn" data-delete-tag="${escapeHtml(label)}" title="Удалить тег" aria-label="Удалить тег ${escapeHtml(label)}">×</button>` : ''}</span>`;
    })
    .join('');

  $('behaviorTagsPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      if (state.selectedTags.includes(tag)) {
        state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      } else {
        state.selectedTags.push(tag);
      }
      renderBehaviorPicker();
    });
  });

  // Удаление кастомного тега из списка пресетов. Карточки собак не переписываем:
  // если тег уже использован, он остаётся в записях и продолжает отображаться.
  $('behaviorTagsPicker').querySelectorAll('.chip-delete-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const tag = btn.dataset.deleteTag;
      if (DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === tag)) return;
      if (!(await confirmAsync(`Удалить тег «${tag}» из списка пресетов?\n\nНа карточках собак тег останется, если он уже использован.`))) return;
      state.customTags = state.customTags.filter((t) => t !== tag);
      state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      await setSetting('customBehaviorTags', state.customTags);
      renderBehaviorPicker();
      showToast('Тег удалён');
    });
  });
}

function renderWarningsPicker() {
  $('warningsPicker').innerHTML = DOG_WARNINGS.map(
    (w) => `
      <button type="button" class="pick-chip ${state.selectedWarnings.includes(w.label) ? `selected type-${w.type}` : ''}" data-warn="${escapeHtml(w.label)}">${escapeHtml(w.label)}</button>`
  ).join('');

  $('warningsPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const label = chip.dataset.warn;
      if (state.selectedWarnings.includes(label)) {
        state.selectedWarnings = state.selectedWarnings.filter((w) => w !== label);
      } else {
        state.selectedWarnings.push(label);
      }
      renderWarningsPicker();
    });
  });
}

// Предупреждения собаки в форме визита — крупно, до начала работы
function updateVisitWarningBanner(dogId) {
  const banner = $('visitWarningBanner');
  if (!banner) return;
  const dog = state.dogs.find((d) => d.id === dogId);
  const ws = dog?.warnings || [];
  if (ws.length) {
    banner.classList.remove('hidden');
    banner.innerHTML = `<div class="warning-banner-title">⚠️ ${escapeHtml(dog.name)}</div><div class="warning-tags">${ws
      .map((w) => `<span class="tag tag-${getWarningType(w)}">${escapeHtml(w)}</span>`)
      .join('')}</div>`;
  } else {
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }
}

function updatePhotoPreview(photoData) {
  state.draftPhoto = photoData || null;
  if (photoData) {
    $('dogPhotoPreview').src = photoData;
    $('dogPhotoPreview').classList.remove('hidden');
    $('photoPlaceholder').classList.add('hidden');
    $('removePhotoBtn').classList.remove('hidden');
  } else {
    $('dogPhotoPreview').src = '';
    $('dogPhotoPreview').classList.add('hidden');
    $('photoPlaceholder').classList.remove('hidden');
    $('removePhotoBtn').classList.add('hidden');
  }
}

function openDogForm(dog = null, prefill = {}) {
  $('dogForm').reset();
  state.slotBindAfterCreate = (!dog && prefill.slotRef) || null;
  $('dogIdInput').value = dog ? dog.id : '';
  $('dogFormTitle').textContent = dog ? 'Редактировать досье' : 'Новый питомец';

  $('dogNameInput').value = dog?.name || (!dog && prefill.name) || '';
  $('dogBreedInput').value = dog?.breed || (!dog && prefill.breed) || '';
  $('dogWeightInput').value = dog?.weight || '';
  $('dogAgeInput').value = dog?.age || '';
  $('dogBirthDateInput').value = dog?.birthDate || '';
  state.selectedWarnings = [...(dog?.warnings || [])];
  renderWarningsPicker();
  $('dogGenderInput').value = dog?.gender || '';
  $('ownerNameInput').value = dog?.ownerName || '';
  $('ownerPhoneInput').value = dog?.ownerPhone || (!dog && prefill.phone) || '';
  $('ownerMessengerInput').value = dog?.ownerMessenger || '';
  $('behaviorNotesInput').value = dog?.behaviorNotes || '';
  $('groomingPrefsInput').value = dog?.groomingPrefs || '';
  $('visitIntervalInput').value = dog?.visitIntervalWeeks ?? '4';
  $('nextVisitDateInput').value = dog?.nextVisitDate || '';

  state.selectedTags = [...(dog?.behaviorTags || [])];
  updatePhotoPreview(dog?.photo || null);
  renderBehaviorPicker();

  if (dog) {
    $('deleteDogWrap').classList.remove('hidden');
  } else {
    $('deleteDogWrap').classList.add('hidden');
  }

  openLayer('dogFormModal');
}

async function handleSaveDog() {
  const name = $('dogNameInput').value.trim();
  if (!name) {
    showToast('Укажите кличку собаки');
    $('dogNameInput').focus();
    return;
  }

  const existingId = $('dogIdInput').value;
  const existing = existingId ? state.dogs.find((d) => d.id === existingId) : null;
  const now = new Date().toISOString();

  const dog = {
    id: existingId || uid('dog'),
    name,
    breed: $('dogBreedInput').value.trim(),
    weight: $('dogWeightInput').value.trim(),
    age: $('dogAgeInput').value.trim(),
    birthDate: $('dogBirthDateInput').value || null,
    warnings: [...state.selectedWarnings],
    gender: $('dogGenderInput').value,
    photo: state.draftPhoto,
    ownerName: $('ownerNameInput').value.trim(),
    ownerPhone: $('ownerPhoneInput').value.trim(),
    ownerMessenger: $('ownerMessengerInput').value.trim(),
    behaviorTags: [...state.selectedTags],
    behaviorNotes: $('behaviorNotesInput').value.trim(),
    groomingPrefs: $('groomingPrefsInput').value.trim(),
    visitIntervalWeeks: Number($('visitIntervalInput').value || 0),
    nextVisitDate: $('nextVisitDateInput').value,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };

  await saveDog(dog);
  if (state.slotBindAfterCreate && !existing) {
    const ref = state.slotBindAfterCreate;
    const slot = state.scheduleDays[ref.date]?.slots.find((s) => s.id === ref.slotId);
    if (slot && !slot.confirmedDogIds.includes(dog.id)) {
      slot.suggestedDogIds = (slot.suggestedDogIds || []).filter((id) => id !== dog.id);
      slot.confirmedDogIds.push(dog.id);
      slot.dogId = slot.confirmedDogIds[0] || null;
      await saveScheduleDays();
    }
  }
  state.slotBindAfterCreate = null;
  bumpBackupChanges();
  uiCloseLayer('dogFormModal');
  showToast(existing ? 'Досье обновлено' : 'Питомец добавлен');
  await loadAll();
}

// Add Visit Modal
function renderProceduresPicker() {
  // Все процедуры: пресеты, сохранённые пользовательские и выбранные —
  // чтобы свои названия не пропадали при рендере и не терялись при сохранении.
  const allProcs = [
    ...DEFAULT_PROCEDURES,
    ...state.customProcedures,
    ...state.selectedProcedures
  ].filter((p, idx, arr) => p && arr.indexOf(p) === idx);
  $('proceduresPicker').innerHTML = allProcs.map((proc) => {
    const selected = state.selectedProcedures.includes(proc);
    return `<button type="button" class="pick-chip ${selected ? 'selected' : ''}" data-proc="${escapeHtml(proc)}">${escapeHtml(proc)}</button>`;
  }).join('');

  $('proceduresPicker').querySelectorAll('.pick-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const proc = chip.dataset.proc;
      if (state.selectedProcedures.includes(proc)) {
        state.selectedProcedures = state.selectedProcedures.filter((p) => p !== proc);
      } else {
        state.selectedProcedures.push(proc);
      }
      renderProceduresPicker();
    });
  });
}

function renderVisitPhotosGrid() {
  const grid = $('visitPhotosGrid');
  const label = $('visitPhotosInputLabel');
  if (!state.draftVisitPhotos.length) {
    grid.innerHTML = '';
    if (label) label.textContent = '📷 Добавить фото (можно несколько)';
    return;
  }
  grid.innerHTML = state.draftVisitPhotos
    .map(
      (src, idx) => `
      <div class="visit-photo-thumb">
        <img src="${src}" alt="Фото ${idx + 1}">
        <button type="button" class="visit-photo-remove" data-photo-idx="${idx}" aria-label="Удалить фото">✕</button>
      </div>`
    )
    .join('');

  grid.querySelectorAll('.visit-photo-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.photoIdx);
      state.draftVisitPhotos.splice(idx, 1);
      renderVisitPhotosGrid();
    });
  });

  if (label) label.textContent = `📷 Добавить фото (ещё ${Math.max(0, MAX_VISIT_PHOTOS - state.draftVisitPhotos.length)})`;
}

function openVisitForm(dogId, visit = null, prefill = {}) {
  $('visitForm').reset();
  $('visitIdInput').value = visit ? visit.id : '';
  $('visitDogIdInput').value = dogId;
  updateVisitWarningBanner(dogId);
  $('visitFormTitle').textContent = visit ? 'Редактировать визит' : 'Новый визит';
  $('visitDateInput').value = visit?.date || prefill.date || todayISO();
  $('visitPriceInput').value = visit?.price || prefill.price || '';
  $('visitNotesInput').value = visit?.notes || '';
  $('updateNextVisitCheck').checked = !visit;

  const procs = [...(visit?.procedures || ['Комплекс'])];
  if (prefill.ozone && !visit && !procs.includes('Озоновая ванна')) procs.push('Озоновая ванна');
  state.selectedProcedures = procs;
  $('visitCustomProcInput').value = '';

  state.draftVisitPhotos = [...(visit?.photos || [])];
  renderVisitPhotosGrid();
  renderProceduresPicker();
  openLayer('visitFormModal');
}

async function handleSaveVisit() {
  const visitId = $('visitIdInput').value;
  const dogId = $('visitDogIdInput').value;
  const date = $('visitDateInput').value;
  if (!dogId || !date) {
    showToast('Укажите дату визита');
    return;
  }

  // Чипы уже содержат выбор; вводимое вручную название добавляем в визит
  // и сохраняем в список частых процедур, чтобы потом выбирать чипом.
  const typed = $('visitCustomProcInput').value.trim();
  const procedures = [...state.selectedProcedures];
  if (typed) {
    const parts = typed.split(',').map((s) => s.trim()).filter(Boolean);
    parts.forEach((p) => {
      if (!procedures.includes(p)) procedures.push(p);
    });
    const newCustom = parts.filter((p) => !DEFAULT_PROCEDURES.includes(p) && !state.customProcedures.includes(p));
    if (newCustom.length) {
      state.customProcedures.push(...newCustom);
      await setSetting('customProcedures', state.customProcedures);
    }
  }

  const existing = visitId ? state.visits.find((v) => v.id === visitId) : null;
  const visit = {
    id: visitId || uid('vis'),
    dogId,
    date,
    price: Number($('visitPriceInput').value || 0),
    procedures,
    photos: [...state.draftVisitPhotos],
    notes: $('visitNotesInput').value.trim(),
    createdAt: existing?.createdAt || new Date().toISOString()
  };

  await saveVisit(visit);
  bumpBackupChanges();

  const dog = state.dogs.find((d) => d.id === dogId);
  if (dog) {
    const updatedDog = { ...dog, updatedAt: new Date().toISOString() };
    if ($('updateNextVisitCheck').checked && Number(dog.visitIntervalWeeks) > 0) {
      updatedDog.nextVisitDate = addWeeksISO(date, dog.visitIntervalWeeks);
    }
    await saveDog(updatedDog);
  }

  uiCloseLayer('visitFormModal');
  showToast(existing ? 'Визит обновлён' : 'Визит сохранён');
  await loadAll();
}

// Reminders Tab
function renderRemindersTab() {
  const container = $('remindersContent');
  const q = state.visitsSearchQuery.trim();
  const matchingDogIds = new Set(
    state.dogs.filter((d) => matchesDogSearch(d, q)).map((d) => d.id)
  );

  const dueDogs = state.dogs
    .filter((d) => !q || matchingDogIds.has(d.id))
    .map((d) => {
      const nextDate = getEffectiveNextVisit(d);
      return { dog: d, diff: diffDaysFromToday(nextDate), badge: getDueBadge(nextDate) };
    })
    .filter((x) => x.badge)
    .sort((a, b) => a.diff - b.diff);

  const overdue = dueDogs.filter((x) => x.diff <= 0);
  const thisWeek = dueDogs.filter((x) => x.diff > 0 && x.diff <= 7);
  const later = dueDogs.filter((x) => x.diff > 7);

  const filteredVisits = state.visits.filter((v) => {
    if (!q) return true;
    if (matchingDogIds.has(v.dogId)) return true;
    const text = [...(v.procedures || []), v.notes || '', formatDateRu(v.date), String(v.price || ''), formatMoney(v.price)].join(' ').toLowerCase();
    return text.includes(q.toLowerCase());
  });

  const renderGroup = (title, items) => {
    if (items.length === 0) return '';
    return `
      <h3 class="section-heading">${title} (${items.length})</h3>
      <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;">
        ${items
          .map(
            ({ dog, badge }) => `
          <article class="dog-card" data-dog-id="${dog.id}">
            ${
              dog.photo
                ? `<img class="dog-avatar" src="${dog.photo}" alt="${escapeHtml(dog.name)}">`
                : `<div class="dog-avatar">🐕</div>`
            }
            <div class="dog-card-body">
              <div class="dog-card-top">
                <h3 class="dog-name">${escapeHtml(dog.name)}${dog.warnings?.length ? ` <span class="warn-badge" title="Есть предупреждения">⚠️</span>` : ''}</h3>
                <span class="due-pill ${badge.cls}">${escapeHtml(badge.text)}</span>
              </div>
              <div class="dog-breed">${escapeHtml(dog.breed || 'Порода не указана')}</div>
              <div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || 'Хозяин')} ${dog.ownerPhone ? `• ${escapeHtml(dog.ownerPhone)}` : ''}</div>
            </div>
          </article>`
          )
          .join('')}
      </div>`;
  };

  if (dueDogs.length === 0 && filteredVisits.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">${q ? '🔍' : '📅'}</div>
        <h2 class="empty-title">${q ? 'Визиты не найдены' : 'Пока нет напоминаний'}</h2>
        <p class="empty-text">${q ? 'Попробуйте другую кличку или номер телефона.' : 'Укажите дату следующего визита в карточке питомца или запишите визит — здесь появится список тех, кого пора пригласить на груминг.'}</p>
      </div>`;
    return;
  }

  const recentVisitsHtml = filteredVisits.slice(0, q ? 50 : 15).map((v) => {
    const dog = state.dogs.find((d) => d.id === v.dogId);
    return `
      <div class="visit-item" data-dog-id="${v.dogId}" style="cursor:pointer;">
        <div class="visit-top">
          <span>${escapeHtml(dog ? dog.name : 'Питомец')} • ${formatDateRu(v.date)}</span>
          <span class="visit-price">${v.price ? formatMoney(v.price) : '—'}</span>
        </div>
        ${dog?.ownerPhone ? `<div class="visit-notes">👤 ${escapeHtml(dog.ownerName || '')} ${escapeHtml(dog.ownerPhone)}</div>` : ''}
        ${v.procedures?.length ? `<div class="visit-procs">${escapeHtml(v.procedures.join(', '))}</div>` : ''}
        ${v.notes ? `<div class="visit-notes">${escapeHtml(v.notes)}</div>` : ''}
        ${
          v.photos && v.photos.length
            ? `<div class="visit-gallery">${v.photos
                .map((src, idx) => `<img class="visit-gallery-img" src="${src}" data-visit-id="${v.id}" data-photo-idx="${idx}" alt="Фото визита ${idx + 1}">`)
                .join('')}</div>`
            : ''
        }
      </div>`;
  }).join('');

  container.innerHTML = `
    ${renderGroup('🔥 Пора пригласить / Просрочено', overdue)}
    ${renderGroup('📆 На этой неделе', thisWeek)}
    ${renderGroup('🗓 Запланировано позже', later)}
    ${
      filteredVisits.length
        ? `<h3 class="section-heading">${q ? `Найденные визиты (${filteredVisits.length})` : 'История визитов'}</h3>
           <div class="dossier-card">${recentVisitsHtml}</div>`
        : ''
    }
  `;

  container.querySelectorAll('.visit-gallery-img').forEach((img) => {
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      const visit = filteredVisits.find((v) => v.id === img.dataset.visitId);
      const idx = Number(img.dataset.photoIdx || 0);
      if (visit?.photos?.length) {
        openLightbox(visit.photos, idx);
      }
    });
  });

  container.querySelectorAll('[data-dog-id]').forEach((el) => {
    el.addEventListener('click', () => openDossier(el.dataset.dogId));
  });
}

// Stats Tab
// Клиенты, у которых следующий визит (явный или по интервалу) уже просрочен
// LTV и средний интервал: средний доход с платившего клиента и средняя частота визитов
function buildClientAnalytics() {
  const revenueByDog = new Map();
  for (const v of state.visits) {
    if (v.dogId && (v.price || 0) > 0) {
      revenueByDog.set(v.dogId, (revenueByDog.get(v.dogId) || 0) + v.price);
    }
  }
  const payingDogs = revenueByDog.size;
  const totalClientRevenue = Array.from(revenueByDog.values()).reduce((s, x) => s + x, 0);
  const avgLtv = payingDogs ? Math.round(totalClientRevenue / payingDogs) : 0;

  const dogVisits = new Map();
  for (const v of state.visits) {
    if (!v.dogId || !v.date) continue;
    if (!dogVisits.has(v.dogId)) dogVisits.set(v.dogId, []);
    dogVisits.get(v.dogId).push(v.date);
  }
  const intervals = [];
  for (const dates of dogVisits.values()) {
    dates.sort();
    for (let i = 1; i < dates.length; i++) {
      const span = Math.round(
        (new Date(`${dates[i]}T00:00:00`) - new Date(`${dates[i - 1]}T00:00:00`)) / 86400000
      );
      if (span > 0) intervals.push(span);
    }
  }
  const avgInterval = intervals.length
    ? Math.round(intervals.reduce((s, x) => s + x, 0) / intervals.length)
    : 0;
  return { payingDogs, avgLtv, avgInterval, intervalsCount: intervals.length };
}

function buildOverdueClients() {
  const today = todayISO();
  return state.dogs
    .map((d) => {
      const next = getEffectiveNextVisit(d);
      if (!next || next >= today) return null;
      const diff = diffDaysFromToday(next);
      return { dog: d, overdueDays: Math.abs(diff) };
    })
    .filter(Boolean)
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

function renderStatsTab() {
  const container = $('statsContent');
  const period = state.statsPeriod || 'month';
  const today = todayISO();
  const [curYear, curMonth] = today.split('-').map(Number);

  const quarterIdx = Math.floor((curMonth - 1) / 3); // 0..3
  const quarterStartMonth = quarterIdx * 3 + 1;
  const quarterStart = `${curYear}-${String(quarterStartMonth).padStart(2, '0')}-01`;
  const qEndYear = quarterStartMonth + 3 > 12 ? curYear + 1 : curYear;
  const qEndMonth = quarterStartMonth + 3 > 12 ? quarterStartMonth + 3 - 12 : quarterStartMonth + 3;
  const quarterEnd = `${qEndYear}-${String(qEndMonth).padStart(2, '0')}-01`;

  const inPeriod = (date) => {
    if (!date) return false;
    if (period === 'all') return true;
    if (period === 'month') return date.startsWith(today.slice(0, 7));
    if (period === 'year') return date.startsWith(today.slice(0, 4));
    return date >= quarterStart && date < quarterEnd;
  };

  const periodVisits = state.visits.filter((v) => inPeriod(v.date));
  const periodRevenue = periodVisits.reduce((s, v) => s + Number(v.price || 0), 0);
  const totalRevenue = state.visits.reduce((s, v) => s + Number(v.price || 0), 0);
  const paidPeriodVisits = periodVisits.filter((v) => Number(v.price) > 0);
  const avgCheck = paidPeriodVisits.length ? Math.round(periodRevenue / paidPeriodVisits.length) : 0;
  const periodLabels = { month: 'за этот месяц', quarter: 'за квартал', year: 'за год', all: 'за всё время' };

  const procCounts = {};
  for (const v of state.visits) {
    for (const p of v.procedures || []) {
      procCounts[p] = (procCounts[p] || 0) + 1;
    }
  }
  const topProcs = Object.entries(procCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Клиентская аналитика
  const totalDogs = state.dogs.length;
  const ninetyDaysAgo = localISO(new Date(Date.now() - 90 * 86400000));
  const activeClients = state.dogs.filter((d) =>
    state.visits.some((v) => v.dogId === d.id && (v.date || '') >= ninetyDaysAgo)
  ).length;
  const repeatClients = state.dogs.filter(
    (d) => state.visits.filter((v) => v.dogId === d.id).length >= 2
  ).length;
  const overdueClients = buildOverdueClients();
  const clientStats = buildClientAnalytics();

  const segBtns = [
    ['month', 'Месяц'],
    ['quarter', 'Квартал'],
    ['year', 'Год'],
    ['all', 'Всё время']
  ]
    .map(([key, label]) => `<button class="seg-btn ${period === key ? 'active' : ''}" data-period="${key}" type="button">${label}</button>`)
    .join('');

  container.innerHTML = `
    <div class="segmented">${segBtns}</div>
    <div class="stat-grid">
      <div class="stat-box">
        <div class="stat-val">${formatMoney(periodRevenue)}</div>
        <div class="stat-label">Доход ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${periodVisits.length}</div>
        <div class="stat-label">Визитов ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${formatMoney(avgCheck)}</div>
        <div class="stat-label">Средний чек ${periodLabels[period]}</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${formatMoney(totalRevenue)}</div>
        <div class="stat-label">Всего за всё время</div>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Популярные процедуры</span></div>
      ${
        topProcs.length
          ? topProcs
              .map(
                ([name, count]) => `
              <div class="visit-item" style="display:flex;justify-content:space-between;">
                <span>${escapeHtml(name)}</span>
                <strong>${count}</strong>
              </div>`
              )
              .join('')
          : '<p class="dog-breed">Пока нет записанных визитов.</p>'
      }
    </div>

    <h3 class="section-heading">Клиенты</h3>
    <div class="stat-grid">
      <div class="stat-box">
        <div class="stat-val">${totalDogs}</div>
        <div class="stat-label">Всего клиентов</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${activeClients}</div>
        <div class="stat-label">Приходили за 90 дн.</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${overdueClients.length}</div>
        <div class="stat-label">Просрочили визит</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${totalDogs ? Math.round((repeatClients / totalDogs) * 100) : 0}%</div>
        <div class="stat-label">Повторных (2+ визита)</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${clientStats.payingDogs ? formatMoney(clientStats.avgLtv) : '—'}</div>
        <div class="stat-label">Средний доход с клиента</div>
      </div>
      <div class="stat-box">
        <div class="stat-val">${clientStats.intervalsCount ? clientStats.avgInterval : '—'}</div>
        <div class="stat-label">Средний интервал, дн.</div>
      </div>
    </div>

    <div class="dossier-card">
      <div class="dossier-card-title"><span>Пора напомнить о визите</span></div>
      ${
        overdueClients.length
          ? overdueClients
              .map(
                ({ dog, overdueDays }) => `
            <div class="visit-item">
              <div class="visit-top">
                <span><strong>${escapeHtml(dog.name)}</strong> • ${overdueDays} ${pluralize(overdueDays, 'день', 'дня', 'дней')} просрочки</span>
              </div>
              <div class="dog-owner-line">👤 ${escapeHtml(dog.ownerName || 'Хозяин')}${dog.ownerPhone ? ` • ${escapeHtml(dog.ownerPhone)}` : ''}</div>
              <div class="contact-actions">
                ${normalizePhoneDigits(dog.ownerPhone) ? `<a class="contact-btn" href="https://wa.me/${normalizePhoneDigits(dog.ownerPhone)}?text=${encodeURIComponent(buildReminderMessage(dog))}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ''}
                ${normalizePhoneDigits(dog.ownerPhone) ? `<button type="button" class="contact-btn max-copy-btn" data-max-dog-id="${dog.id}">✉️ МАКС</button>` : ''}
                <button type="button" class="contact-btn remind-share-btn" data-remind-dog-id="${dog.id}">📅 Напомнить</button>
              </div>
            </div>`
              )
              .join('')
          : '<p class="dog-breed">Все клиенты в графике — просрочек нет.</p>'
      }
    </div>
  `;

  container.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statsPeriod = btn.dataset.period;
      renderStatsTab();
    });
  });

  container.querySelectorAll('.max-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dog = state.dogs.find((d) => d.id === btn.dataset.maxDogId);
      if (dog) openMaxContact(dog);
    });
  });

  container.querySelectorAll('.remind-share-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dog = state.dogs.find((d) => d.id === btn.dataset.remindDogId);
      if (dog) shareReminder(dog);
    });
  });
}

// Экспорт бэкапа в JSON; имя файла с текущей датой: airgroom-backup-YYYY-MM-DD.json
async function exportBackupToFile() {
  const data = await exportAllData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `airgroom-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  markBackupDone();
  showToast('Резервная копия скачана');
  updateBackupBanner();
  if (state.activeTab === 'settings') renderSettingsTab();
}

// ===================== ГРАФИК (расписание на день) =====================

const MONTH_STEMS = [
  ['декабр', 12], ['ноябр', 11], ['октябр', 10], ['сентябр', 9], ['август', 8],
  ['июл', 7], ['июн', 6], ['май', 5], ['апрел', 4], ['март', 3], ['феврал', 2], ['январ', 1]
];
const WEEKDAYS_FULL_RU = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const WEEKDAYS_SHORT_RU = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTH_NAMES_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function findMonthStem(word) {
  const w = String(word || '').toLowerCase();
  for (const [stem, num] of MONTH_STEMS) {
    if (w.startsWith(stem)) return num;
  }
  return null;
}

// Ключ телефона для сопоставления: 8902... → 7902..., 10-значный мобильный → 7 + номер
function phoneKey(phone) {
  let d = normalizePhoneDigits(phone);
  if (d.length === 10 && (d.startsWith('9') || d.startsWith('8'))) d = '7' + d;
  return d;
}

function tryParseDateHeader(line) {
  const l = String(line || '').toLowerCase();
  const nowD = new Date(`${todayISO()}T00:00:00`);
  let day = null;
  let month = null;
  let explicitYear = null;

  // числовой формат: 17.12 / 17.12.2026 (только день целиком; без года и при дне <= 12
  // неоднозначно с временем HH.MM — такое считаем временем)
  const num = l.match(/^(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{2,4}))?(?:\s+[а-яё]+)?$/);
  if (num) {
    day = parseInt(num[1], 10);
    month = parseInt(num[2], 10);
    if (num[3]) explicitYear = parseInt(num[3].length === 2 ? `20${num[3]}` : num[3], 10);
    if (!explicitYear && day <= 12) return null;
  } else {
    // «17 декабря», «24 ДЕКАБРЯ, ЧЕТВЕРГ», «4 января»
    const m = l.match(/(\d{1,2})\s+([а-яё]+)/);
    if (m) {
      const stem = findMonthStem(m[2]);
      if (stem) {
        day = parseInt(m[1], 10);
        month = stem;
      }
    }
    if (!month) {
      // «четверг 17 декабря»
      const m2 = l.match(/([а-яё]+)\s+(\d{1,2})\s+([а-яё]+)/);
      if (m2) {
        const stem2 = findMonthStem(m2[3]);
        if (stem2) {
          day = parseInt(m2[2], 10);
          month = stem2;
        }
      }
    }
  }

  if (!month || !day || month < 1 || month > 12 || day < 1 || day > 31) return null;
  let year = nowD.getFullYear();
  if (explicitYear) year = explicitYear;
  else if (nowD.getMonth() - (month - 1) >= 6) year += 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function extractSlotFields(text) {
  let raw = String(text || '');
  let phone = '';
  let price = null;
  const pm = raw.match(/(?<![\dа-яёa-zA-Z])(\+?\d[\d\s\-\(\)!]{7,18}\d[!+]*)/);
  if (pm) {
    const cand = pm[1].replace(/[!+\s]+$/, '');
    const digits = normalizePhoneDigits(cand);
    if (digits.length === 10 || digits.length === 11) {
      phone = digits;
      raw = (raw.slice(0, pm.index) + raw.slice(pm.index + pm[1].length)).trim();
    }
  }
  const prm = raw.match(/(\d[\d\s]{0,6})\s*(?:руб[а-яё]*\.?|₽|р(?![а-яё]))/i);
  if (prm) {
    const val = parseInt(prm[1].replace(/\s/g, ''), 10);
    if (val >= 100 && val <= 100000) {
      price = val;
      raw = (raw.slice(0, prm.index) + raw.slice(prm.index + prm[0].length)).trim();
    }
  }
  raw = raw.replace(/\s{2,}/g, ' ').trim();
  raw = raw.replace(/[\s,;:\-–—]+$/, '').trim();
  return { rawText: raw, phone, price };
}

// Автопоиск собак для слота: сначала по телефону, затем по кличке (>= 3 симв.)
// с уточнением по породе, если нашлось несколько тёзок.
// Словарь частых пород и их словоформ: автозаполнение карточки из слота графика
const BREED_ALIASES = [
  ['йорк', 'Йоркширский терьер'],
  ['шпиц', 'Шпиц'],
  ['мальтезе', 'Мальтезе'],
  ['пудель', 'Пудель'],
  ['мальтипу', 'Мальтипу'],
  ['хаски', 'Хаски'],
  ['самоед', 'Самоед'],
  ['бишон', 'Бишон фризе'],
  ['цверг', 'Цвергшнауцер'],
  ['джек рассел', 'Джек-рассел-терьер'],
  ['акита', 'Акита'],
  ['чау', 'Чау-чау'],
  ['хохлатая', 'Китайская хохлатая'],
  ['корги', 'Корги'],
  ['чихуахуа', 'Чихуахуа'],
  ['такса', 'Такса'],
  ['мопс', 'Мопс'],
  ['гриффон', 'Гриффон'],
  ['болонка', 'Болонка']
];

function formatPhonePretty(digits) {
  const d = normalizePhoneDigits(digits);
  if (d.length === 11) return `+${d[0]} (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}`;
  if (d.length === 10) return `+7 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8)}`;
  return String(digits || '').trim();
}

// Автозаполнение новой карточки из слота: кличка, порода, телефон.
// Из текста убираются телефон, цена, «озон», скобки-пометки, «напомнить…» и найденная порода.
function extractDogDraftFromSlot(slot) {
  const cleaned = `${slot?.rawText || ''} ${slot?.note || ''}`
    .replace(/\([^)]*\)/g, ' ')
    .replace(OZONE_RE_G, ' ')
    .replace(/напомн[а-яё]*/gi, ' ')
    .toLowerCase();
  const words = cleaned.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const findBreed = (pairs) => {
    for (const [alias, canon] of pairs) {
      if (alias.includes(' ')) {
        if (cleaned.includes(alias)) return { canon, word: '' };
      } else {
        // короткие алиасы — по полному совпадению, длинные — по общему началу (форма слова:
        // «померанец» ~ «померански», «вестхайленд» ~ «вест»)
        const head = alias.length >= 5 ? alias.slice(0, 5) : alias;
        const w = words.find((x) => x.startsWith(head) && x.length >= head.length);
        if (w) return { canon, word: w };
      }
    }
    return null;
  };
  let hit = findBreed(BREED_ALIASES);
  let breed = hit ? hit.canon : '';
  let breedWord = hit ? hit.word : '';
  if (!breed) {
    const dict = new Map();
    for (const d of state.dogs) {
      const b = (d.breed || '').toLowerCase().trim();
      if (!b) continue;
      for (const w of b.split(/\s+/)) {
        if (w.length >= 4 && !dict.has(w)) dict.set(w, d.breed);
      }
    }
    hit = findBreed(Array.from(dict, ([alias, canon]) => [alias, canon]));
    if (hit) { breed = hit.canon; breedWord = hit.word; }
  }
  let rest = cleaned;
  if (breed) {
    const pat = breedWord || breed.toLowerCase();
    rest = rest.split(pat).join(' ');
  }
  const nameWord = rest
    .replace(/\+?\d[\d\s\-()]{7,18}\d/g, ' ')
    .replace(/(\d[\d\s]{0,6})\s*(?:руб[а-яё]*\.?|₽|р(?![а-яё]))/gi, ' ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w))[0] || '';
  const name = nameWord ? nameWord[0].toUpperCase() + nameWord.slice(1) : '';
  return { name, breed, ownerPhone: slot?.phone ? formatPhonePretty(slot.phone) : '' };
}

// «Озон» — стоп-слово: это услуга (озоновая ванна), а не кличка, в матчинге собак не участвует.
const OZONE_RE = /(?:^|[\s,.;:!?()])озон(?:$|[\s,.;:!?()])/i;
const OZONE_RE_G = /(?:^|[\s,.;:!?()])озон(?:$|[\s,.;:!?()])/gi;

function matchSlotDogs(rawText, note, phone) {
  const text = `${rawText || ''} ${note || ''}`.replace(OZONE_RE_G, ' ').toLowerCase();
  if (phone) {
    const key = phoneKey(phone);
    if (key.length >= 10) {
      const byPhone = state.dogs.filter((d) => d.ownerPhone && phoneKey(d.ownerPhone) === key);
      if (byPhone.length) {
        const named = byPhone.find((d) => {
          const name = (d.name || '').toLowerCase().trim();
          return name.length >= 3 && text.includes(name);
        });
        return { matched: byPhone, primary: named || byPhone[0], method: 'phone' };
      }
    }
  }
  const byName = state.dogs.filter((d) => {
    const name = (d.name || '').toLowerCase().trim();
    return name.length >= 3 && text.includes(name);
  });
  if (byName.length <= 1) return { matched: byName, primary: byName[0] || null, method: 'name' };
  const withBreed = byName.filter((d) => {
    const breed = (d.breed || '').toLowerCase().trim();
    if (!breed) return false;
    return breed.split(/[\s,\-]+/).some((w) => w.length >= 3 && text.includes(w));
  });
  const matched = withBreed.length ? withBreed : byName;
  return { matched, primary: matched[0], method: 'name' };
}

function dogHasAttention(dog) {
  if (dog?.warnings && dog.warnings.length) return true;
  return (dog?.behaviorTags || []).some((t) => ['danger', 'warn'].includes(getTagType(t)));
}

function makeSlot(time, initialText) {
  const slot = {
    id: uid('slot'),
    time,
    rawText: '',
    note: '',
    phone: '',
    price: null,
    dogId: null,
    confirmedDogIds: [],
    suggestedDogIds: []
  };
  slot.__text = initialText || '';
  const f = extractSlotFields(slot.__text);
  slot.rawText = f.rawText;
  slot.phone = f.phone;
  slot.price = f.price;
  return slot;
}

// Разбор текста расписания из мессенджера. Возвращает { days, dayCount, slotCount }.
function parseScheduleText(text) {
  const days = {};
  const ensureDay = (date) => {
    if (!days[date]) days[date] = { isDayOff: false, slots: [] };
    return days[date];
  };
  let curDay = null;
  let curSlot = null;
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const dh = tryParseDateHeader(line);
    if (dh) {
      curDay = ensureDay(dh);
      if (/выходн/i.test(line)) curDay.isDayOff = true;
      curSlot = null;
      // дата и время в одной строке: «4 января 10:00 Кто-то»
      const monthIdx = line.toLowerCase().search(/[а-яё]/);
      if (monthIdx >= 0) {
        const tail = line.slice(monthIdx);
        const tmatch = tail.match(/(\d{1,2})[.:](\d{2})(?!\d)/);
        if (tmatch) {
          const rest = tail.slice(tmatch.index + tmatch[0].length).replace(/^[\s,\-–—:;]+/, '').trim();
          curSlot = makeSlot(`${String(Math.min(parseInt(tmatch[1], 10), 23)).padStart(2, '0')}:${tmatch[2]}`, rest);
          curDay.slots.push(curSlot);
        }
      }
      continue;
    }
    if (/выходн/i.test(line)) {
      if (curDay) curDay.isDayOff = true;
      continue;
    }
    const tm = line.match(/^(\d{1,2})[.:](\d{2})(?!\d)/);
    if (tm) {
      if (!curDay) curDay = ensureDay(todayISO());
      const hh = Math.min(parseInt(tm[1], 10), 23);
      const rest = line.slice(tm[0].length).replace(/^[\s,\-–—:;]+/, '').trim();
      curSlot = makeSlot(`${String(hh).padStart(2, '0')}:${tm[2]}`, rest);
      curDay.slots.push(curSlot);
      continue;
    }
    if (curSlot) {
      curSlot.__text = curSlot.__text ? `${curSlot.__text} ${line}` : line;
      const f = extractSlotFields(curSlot.__text);
      curSlot.rawText = f.rawText;
      if (f.phone) curSlot.phone = f.phone;
      if (f.price) curSlot.price = f.price;
      continue;
    }
    // строки до первой даты/времени игнорируем
  }
  for (const day of Object.values(days)) {
    for (const slot of day.slots) {
      delete slot.__text;
      slot.hasOzone = OZONE_RE.test(`${slot.rawText || ''} ${slot.note || ''}`);
      const { matched, method } = matchSlotDogs(slot.rawText, slot.note, slot.phone);
      if (method === 'phone') {
        slot.confirmedDogIds = matched.map((d) => d.id);
        slot.suggestedDogIds = [];
        slot.dogId = slot.confirmedDogIds[0] || null;
      } else if (matched.length) {
        slot.confirmedDogIds = [];
        slot.suggestedDogIds = matched.map((d) => d.id);
        slot.dogId = null;
      } else {
        slot.confirmedDogIds = [];
        slot.suggestedDogIds = [];
        slot.dogId = null;
      }
    }
  }
  return {
    days,
    dayCount: Object.keys(days).length,
    slotCount: Object.values(days).reduce((a, d) => a + d.slots.length, 0)
  };
}

// Обратная совместимость: старые слоты (dogId/matchedDogIds) -> confirmedDogIds/suggestedDogIds
function normalizeScheduleSlots() {
  for (const day of Object.values(state.scheduleDays)) {
    for (const slot of day.slots || []) {
      if (!Array.isArray(slot.confirmedDogIds)) {
        slot.confirmedDogIds = slot.dogId ? [slot.dogId] : [];
      }
      if (!Array.isArray(slot.suggestedDogIds)) {
        slot.suggestedDogIds = (Array.isArray(slot.matchedDogIds) ? slot.matchedDogIds : [])
          .filter((id) => !slot.confirmedDogIds.includes(id));
      }
      if (typeof slot.hasOzone !== 'boolean') {
        slot.hasOzone = OZONE_RE.test(`${slot.rawText || ''} ${slot.note || ''}`);
      }
      slot.dogId = slot.confirmedDogIds[0] || null;
      delete slot.matchedDogIds;
    }
  }
}

async function saveScheduleDays() {
  await setSetting('scheduleDays', state.scheduleDays);
  bumpBackupChanges();
}

// Переключатель «График / Напоминания» внутри таба «Визиты»
function applyRemindersMode() {
  const isSchedule = state.scheduleView !== 'reminders';
  const seg = $('scheduleSeg');
  if (seg) {
    seg.querySelectorAll('.seg-btn').forEach((b) =>
      b.classList.toggle('active', (b.dataset.schedView === 'schedule') === isSchedule)
    );
  }
  $('scheduleView').classList.toggle('hidden', !isSchedule);
  $('remindersContent').classList.toggle('hidden', isSchedule);
  const search = $('remindersSearch');
  if (search) search.classList.toggle('hidden', isSchedule);
}

function shiftDate(dateStr, delta) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return localISO(d);
}

function formatScheduleDate(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  const yearSuffix = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTH_NAMES_GEN[d.getMonth()]}${yearSuffix}`;
}

// Локальная ISO-дата без toISOString: в часовых поясах восточнее UTC полночь локального дня
// уходит в UTC предыдущего дня, и slice(0,10) вернул бы вчерашнее число.
function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function mondayOf(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localISO(d);
}

function getWeekDates(dateStr) {
  const monday = mondayOf(dateStr);
  return Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
}

// Занятый слот: есть текст записи или привязана собака; пустые окна не считаются
function slotIsBusy(slot) {
  return Boolean(
    (slot.rawText && slot.rawText.trim()) ||
    (slot.note && slot.note.trim()) ||
    (slot.confirmedDogIds && slot.confirmedDogIds.length) ||
    slot.dogId
  );
}

function weekDayDotsHtml(day) {
  if (!day) return '';
  if (day.isDayOff) return '<span class="cell-off-mark">🌴</span>';
  const busy = (day.slots || []).filter(slotIsBusy).length;
  if (!busy) return '';
  const shown = Math.min(busy, 6);
  const cls = busy >= 5 ? 'high' : busy >= 3 ? 'med' : 'low';
  return `<span class="cell-dots">${Array.from({ length: shown }, () => `<i class="wdot ${cls}"></i>`).join('')}</span>`;
}

// Недельный мини-календарь: карусель из 3 панелей (прошлая/текущая/следующая неделя).
// Живой свайп с отслеживанием пальца — см. bindScheduleWeekSwipe.
function renderScheduleWeekCells(week, selectedDate) {
  const today = todayISO();
  return week
    .map((d) => {
      const day = state.scheduleDays[d];
      const dt = new Date(`${d}T00:00:00`);
      const cls = [
        'sched-day-cell',
        d === selectedDate ? 'active' : '',
        d === today && d !== selectedDate ? 'today' : '',
        day?.isDayOff ? 'off' : ''
      ]
        .filter(Boolean)
        .join(' ');
      return `
      <button type="button" class="${cls}" data-act="sched-date" data-date="${d}">
        <span class="cell-dow">${WEEKDAYS_SHORT_RU[dt.getDay()]}</span>
        <span class="cell-num">${Number(d.slice(8, 10))}</span>
        ${weekDayDotsHtml(day)}
      </button>`;
    })
    .join('');
}

function renderScheduleWeekGrid(date) {
  const monday = mondayOf(date);
  const panels = [shiftDate(monday, -7), monday, shiftDate(monday, 7)]
    .map((m) => getWeekDates(m))
    .map((week) => `<div class="sched-week-panel">${renderScheduleWeekCells(week, date)}</div>`)
    .join('');
  return `
    <div class="sched-week-wrap" id="schedWeekWrap">
      <div class="sched-week-track" id="schedWeekTrack">${panels}</div>
    </div>`;
}

// Свайп-карусель недель: трек из 3 панелей следует за пальцем, на отпускание —
// доводка до соседней недели (порог 55px или быстрый смах), затем смена даты ±7.
// Тап без сдвига не перехватывается — выбор дня остаётся на обычном click.
function bindScheduleWeekSwipe() {
  const wrap = $('schedWeekWrap');
  const track = $('schedWeekTrack');
  if (!wrap || !track) return;
  const REST = 'translate3d(-33.3333%, 0, 0)';
  const PREV = 'translate3d(0%, 0, 0)';
  const NEXT = 'translate3d(-66.6666%, 0, 0)';
  let startX = 0;
  let startY = 0;
  let startT = 0;
  let dragging = false;
  let locked = false;

  wrap.addEventListener('touchstart', (e) => {
    if (!e.touches.length || locked) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startT = Date.now();
    dragging = true;
    track.style.transition = 'none';
  }, { passive: true });

  wrap.addEventListener('touchmove', (e) => {
    if (!dragging || locked || !e.touches.length) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (Math.abs(dx) > Math.abs(dy)) {
      const max = wrap.clientWidth * 0.9;
      const clamped = Math.max(-max, Math.min(max, dx));
      track.style.transform = `translate3d(calc(-33.3333% + ${clamped}px), 0, 0)`;
    }
  }, { passive: true });

  wrap.addEventListener('touchend', (e) => {
    if (!dragging || locked) return;
    dragging = false;
    const touch = e.changedTouches && e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const fling = Math.abs(dx) > 30 && Date.now() - startT < 220;
    track.style.transition = 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)';
    if ((Math.abs(dx) > 55 || fling) && Math.abs(dx) > Math.abs(dy)) {
      locked = true;
      const dir = dx < 0 ? 1 : -1; // влево — следующая неделя (+7), вправо — предыдущая (-7)
      track.style.transform = dir > 0 ? NEXT : PREV;
      setTimeout(() => {
        state.scheduleDate = shiftDate(state.scheduleDate, dir * 7);
        renderScheduleView();
        locked = false;
      }, 260);
      return;
    }
    track.style.transform = REST;
  }, { passive: true });
}

function plateAvatarHtml(dog, cls = '') {
  const klass = cls ? `plate-ava ${cls}` : 'plate-ava';
  if (dog.photo) return `<img class="${klass}" src="${dog.photo}" alt="">`;
  return `<span class="${klass} plate-ava-ph">🐕</span>`;
}

// Детали для различения тёзок: Порода • Хозяин • тел. XXXX (последние 4 цифры телефона)
function slotDogDetails(dog) {
  const parts = [];
  if (dog.breed) parts.push(dog.breed);
  if (dog.ownerName) parts.push(dog.ownerName);
  const ph = dog.ownerPhone ? String(dog.ownerPhone).replace(/\D/g, '') : '';
  if (ph.length >= 4) parts.push(`тел. ${ph.slice(-4)}`);
  return parts.join(' • ');
}

function confirmedPlateHtml(date, slot, dog) {
  const att = dogHasAttention(dog);
  const meta = `${dog.breed || ''}${dog.ownerName ? ` (${dog.ownerName})` : ''}`.trim();
  return `
    <div class="sched-dog-plate plate-confirmed" data-act="dog-plate" data-dog-id="${dog.id}" title="Открыть досье">
      ${plateAvatarHtml(dog, 'ava-sm')}
      <span class="plate-text">
        <span class="plate-name">${escapeHtml(dog.name)}${att ? ' ⚠️' : ''}</span>
        ${meta ? `<span class="plate-detail">${escapeHtml(meta)}</span>` : ''}
      </span>
      <span class="plate-x" data-act="plate-unbind" data-date="${date}" data-slot-id="${slot.id}" data-dog-id="${dog.id}" title="Отвязать">✕</span>
    </div>`;
}

function suggestedPlateHtml(date, slot, dog) {
  const details = slotDogDetails(dog);
  return `
    <div class="sched-dog-suggest" title="Возможная привязка по кличке">
      <button type="button" class="dog-plate-left" data-act="dog-plate" data-dog-id="${dog.id}" title="Открыть досье">
        ${plateAvatarHtml(dog)}
        <span class="dog-plate-text">
          <span class="plate-name">Возможно: ${escapeHtml(dog.name)}</span>
          ${details ? `<span class="plate-detail">${escapeHtml(details)}</span>` : ''}
        </span>
      </button>
      <span class="dog-plate-actions">
        <button type="button" class="plate-btn plate-yes" data-act="plate-confirm" data-date="${date}" data-slot-id="${slot.id}" data-dog-id="${dog.id}" title="Подтвердить привязку">✓</button>
        <button type="button" class="plate-btn plate-no" data-act="plate-reject" data-date="${date}" data-slot-id="${slot.id}" data-dog-id="${dog.id}" title="Убрать">✕</button>
      </span>
    </div>`;
}

function renderSlotCard(date, slot, isDayOff) {
  const confirmed = (slot.confirmedDogIds || [])
    .map((id) => state.dogs.find((x) => x.id === id))
    .filter(Boolean);
  const suggested = (slot.suggestedDogIds || [])
    .filter((id) => !slot.confirmedDogIds.includes(id))
    .map((id) => state.dogs.find((x) => x.id === id))
    .filter(Boolean);
  const primaryId = confirmed[0] ? confirmed[0].id : null;
  const noteLine = slot.rawText || slot.note || '';
  const free = !noteLine && !confirmed.length;
  const plates = confirmed
    .map((d) => confirmedPlateHtml(date, slot, d))
    .concat(suggested.map((d) => suggestedPlateHtml(date, slot, d)));
  const platesRow = plates.length
    ? `
        ${plates.join('')}
        <div class="slot-actions">
          <button type="button" class="btn btn-primary btn-sm" data-act="slot-visit" data-date="${date}" data-slot-id="${slot.id}" data-dog-id="${primaryId || ''}">+ Визит</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="slot-bind" data-date="${date}" data-slot-id="${slot.id}" title="Привязать ещё">🐕</button>
        </div>`
    : `
        <div class="slot-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-act="slot-adddog" data-date="${date}" data-slot-id="${slot.id}">+ В базу</button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="slot-bind" data-date="${date}" data-slot-id="${slot.id}">🐕 Привязать</button>
        </div>`;
  return `
    <div class="slot-card ${isDayOff ? 'slot-dayoff' : ''}">
      <div class="slot-row">
        <span class="slot-time">${escapeHtml(slot.time || '')}</span>
        <div class="slot-text ${free ? 'slot-free-text' : ''}">${noteLine ? escapeHtml(noteLine) : 'Свободно'}</div>
        ${slot.hasOzone ? '<span class="ozone-badge" title="В записи есть озоновая ванна">🫧 Озоновая ванна</span>' : ''}
        <div class="slot-icons">
          <button type="button" class="slot-icon-btn" data-act="slot-edit" data-date="${date}" data-slot-id="${slot.id}" aria-label="Изменить слот">✏️</button>
          <button type="button" class="slot-icon-btn slot-del" data-act="slot-del" data-date="${date}" data-slot-id="${slot.id}" aria-label="Удалить слот">✕</button>
        </div>
      </div>
      <div class="slot-plates">${platesRow}</div>
    </div>`;
}

// Тело одного дня графика (пустой день / карточки слотов + кнопка) — панель дневной карусели.
function renderDayBody(date) {
  const day = state.scheduleDays[date];
  if (!day || (!day.slots.length && !day.isDayOff)) {
    return `
      <div class="empty-state">
        <div class="empty-emoji">🗓</div>
        <h2 class="empty-title">На этот день графика нет</h2>
        <p class="dog-breed">Вставь расписание из мессенджера — даты, время и клички распознаются сами.</p>
        <button type="button" class="btn btn-primary" data-act="sched-import">📋 Вставить график</button>
        <button type="button" class="btn btn-secondary" data-act="sched-addslot" style="margin-top:8px;">+ Слот вручную</button>
      </div>`;
  }
  return `
      ${
        day.slots.length
          ? `<div class="sched-slots">${day.slots
              .map((s) => renderSlotCard(date, s, day.isDayOff))
              .join('')}</div>`
          : ''
      }
      <button type="button" class="btn btn-secondary" data-act="sched-addslot">+ Слот</button>`;
}

function renderScheduleView() {
  applyRemindersMode();
  const container = $('scheduleView');
  if (!container) return;
  if (!state.scheduleDate) state.scheduleDate = todayISO();
  const date = state.scheduleDate;
  const day = state.scheduleDays[date];
  const selDate = new Date(`${date}T00:00:00`);
  const weekday = WEEKDAYS_FULL_RU[selDate.getDay()];
  const dayoffChip = `<button type="button" class="sched-dayoff-chip ${day?.isDayOff ? 'active' : ''}" data-act="sched-dayoff">🏖 Выходной</button>`;

  const body = renderDayBody(date);

  container.innerHTML = `
    <div class="sched-header">
      <button type="button" class="sched-nav" data-act="sched-prev" aria-label="Предыдущий день">‹</button>
      <div class="sched-title">
        <div class="sched-date">${escapeHtml(formatScheduleDate(date))}</div>
        <div class="sched-weekday">${weekday} ${dayoffChip}</div>
      </div>
      <button type="button" class="sched-nav" data-act="sched-next" aria-label="Следующий день">›</button>
    </div>

    <div class="sched-quick">
      <button type="button" class="sched-chip ${date === todayISO() ? 'active' : ''}" data-act="sched-today">Сегодня</button>
      <button type="button" class="sched-chip ${date === shiftDate(todayISO(), 1) ? 'active' : ''}" data-act="sched-tomorrow">Завтра</button>
      <button type="button" class="sched-chip sched-import-chip" data-act="sched-import">📋 Вставить график</button>
    </div>

    ${renderScheduleWeekGrid(date)}

    <div class="sched-days-wrap" id="schedDaysWrap">
      <div class="sched-days-track" id="schedDaysTrack">
        ${[shiftDate(date, -1), date, shiftDate(date, 1)]
          .map((d) => `<div class="sched-days-panel">${renderDayBody(d)}</div>`)
          .join('')}
      </div>
    </div>`;
  bindScheduleWeekSwipe();
  bindScheduleDaySwipe();
}

// Тактильная карусель дней: трек [вчера, сегодня, завтра] следует за пальцем,
// ось блокируется при первом сдвиге > 8px (горизонталь забирает жест, вертикаль — скролл).
function bindScheduleDaySwipe() {
  const wrap = $('schedDaysWrap');
  const track = $('schedDaysTrack');
  if (!wrap || !track) return;
  const REST = 'translate3d(-33.3333%, 0, 0)';
  const PREV = 'translate3d(0%, 0, 0)';
  const NEXT = 'translate3d(-66.6666%, 0, 0)';
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let locked = false;
  let lockAxis = null;

  wrap.addEventListener('touchstart', (e) => {
    if (!e.touches.length || locked) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    dragging = true;
    lockAxis = null;
    track.style.transition = 'none';
  }, { passive: true });

  wrap.addEventListener('touchmove', (e) => {
    if (!dragging || locked || !e.touches.length) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (lockAxis === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      lockAxis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
    }
    if (lockAxis !== 'x') return; // вертикаль — нативный скролл страницы
    e.preventDefault();
    track.style.transform = `translate3d(calc(-33.3333% + ${dx}px), 0, 0)`;
  }, { passive: false });

  wrap.addEventListener('touchend', (e) => {
    if (!dragging || locked) return;
    dragging = false;
    if (lockAxis !== 'x') return;
    const touch = e.changedTouches && e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - startX;
    track.style.transition = 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
    if (Math.abs(dx) > 65) {
      locked = true;
      const dir = dx > 0 ? -1 : 1; // вправо — вчера (-1), влево — завтра (+1)
      track.style.transform = dx > 0 ? PREV : NEXT;
      setTimeout(() => {
        state.scheduleDate = shiftDate(state.scheduleDate, dir);
        renderScheduleView();
        locked = false;
      }, 250);
      return;
    }
    track.style.transform = REST;
  }, { passive: true });
}

function openScheduleImport() {
  $('scheduleImportInput').value = '';
  $('scheduleImportPreview').innerHTML = '';
  updateImportClearVisibility();
  openLayer('scheduleImportModal');
}

// Быстрая вставка графика из буфера обмена.
// Ошибка доступа (iOS Safari, не-HTTPS) — фокус на поле и подсказка вставить вручную.
async function pasteScheduleFromClipboard() {
  const ta = $('scheduleImportInput');
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) {
      showToast('Буфер обмена пуст');
      return;
    }
    ta.value = text;
    ta.focus();
    updateScheduleImportPreview();
    showToast('Текст вставлен');
  } catch (err) {
    ta.focus();
    showToast('Нажмите на поле и выберите «Вставить»');
  }
}

function updateImportClearVisibility() {
  const btn = $('scheduleClearBtn');
  if (btn) btn.classList.toggle('hidden', !$('scheduleImportInput').value.trim());
}

function updateScheduleImportPreview() {
  updateImportClearVisibility();
  const parsed = parseScheduleText($('scheduleImportInput').value);
  const entries = Object.keys(parsed.days).sort();
  $('scheduleImportPreview').innerHTML = entries.length
    ? entries
        .map((d) => {
          const day = parsed.days[d];
          const label = day.isDayOff
            ? 'выходной'
            : `${day.slots.length} ${pluralize(day.slots.length, 'слот', 'слота', 'слотов')}`;
          return `<div class="sched-preview-line">🗓 ${escapeHtml(formatScheduleDate(d))} — ${label}</div>`;
        })
        .join('')
    : '<div class="sched-preview-line">Даты не распознаны — проверь формат (17 декабря, 11:00 ...)</div>';
}

// Повторный импорт: день полностью перезаписывается распарсенным (без дублей по времени).
// Даты, которых нет в новом тексте, остаются без изменений. Ручные привязки (confirmedDogIds)
// переносятся со старого слота, если время совпало и совпадает текст записи или основная кличка.
function mergeScheduleDay(prev, fresh) {
  const prevByTime = new Map((prev.slots || []).map((s) => [s.time, s]));
  return {
    isDayOff: fresh.isDayOff,
    slots: fresh.slots.map((s) => {
      const old = prevByTime.get(s.time);
      if (!old) return s;
      if (old.note) s.note = old.note;
      s.hasOzone = OZONE_RE.test(`${s.rawText || ''} ${s.note || ''}`);
      const oldConfirmed = (Array.isArray(old.confirmedDogIds) ? old.confirmedDogIds : [])
        .filter((id) => state.dogs.some((d) => d.id === id));
      if (!oldConfirmed.length) return s;
      const oldDog = state.dogs.find((d) => d.id === oldConfirmed[0]);
      const textsEqual = (old.rawText || '') === (s.rawText || '');
      const oldName = (oldDog?.name || '').toLowerCase().trim();
      const nameInNew = oldName.length >= 3 && (s.rawText || '').toLowerCase().includes(oldName);
      const samePrimary = (s.confirmedDogIds || [])[0] === oldConfirmed[0];
      if (!textsEqual && !nameInNew && !samePrimary) return s;
      const merged = new Set(oldConfirmed);
      for (const id of s.confirmedDogIds || []) merged.add(id);
      s.confirmedDogIds = Array.from(merged);
      s.dogId = s.confirmedDogIds[0] || null;
      s.suggestedDogIds = (s.suggestedDogIds || []).filter((id) => !s.confirmedDogIds.includes(id));
      return s;
    })
  };
}

async function handleScheduleImport() {
  const parsed = parseScheduleText($('scheduleImportInput').value);
  const dates = Object.keys(parsed.days);
  if (!dates.length) {
    showToast('Не распознал ни одной даты — проверь текст');
    return;
  }
  const days = { ...state.scheduleDays };
  for (const date of dates) {
    const fresh = parsed.days[date];
    const prev = days[date];
    if (!prev) {
      days[date] = fresh;
      continue;
    }
    days[date] = mergeScheduleDay(prev, fresh);
  }
  state.scheduleDays = days;
  await saveScheduleDays();
  const totalSlots = parsed.slotCount;
  showToast(`График обновлён: ${parsed.dayCount} ${pluralize(parsed.dayCount, 'день', 'дня', 'дней')}, ${totalSlots} ${pluralize(totalSlots, 'слот', 'слота', 'слотов')}`);
  uiCloseLayer('scheduleImportModal');
  const near = dates.filter((d) => d >= todayISO()).sort();
  state.scheduleDate = near[0] || dates.sort()[0];
  state.scheduleView = 'schedule';
  applyRemindersMode();
  renderScheduleView();
}

function openSlotForm(date, slot = null) {
  state.slotDraft = { date, slotId: slot ? slot.id : null };
  $('slotFormTitle').textContent = slot ? 'Изменить слот' : 'Новый слот';
  $('slotTimeInput').value = slot ? slot.time || '' : '';
  $('slotNoteInput').value = slot ? slot.note || slot.rawText || '' : '';
  $('slotPhoneInput').value = slot && slot.phone ? `+${phoneKey(slot.phone)}` : '';
  $('slotPriceInput').value = slot && slot.price != null ? slot.price : '';
  openLayer('slotFormModal');
}

async function handleSaveSlot() {
  const time = $('slotTimeInput').value;
  if (!time) {
    showToast('Укажите время слота');
    return;
  }
  const phoneDigits = normalizePhoneDigits($('slotPhoneInput').value.trim());
  const phone = phoneDigits.length >= 10 && phoneDigits.length <= 11 ? phoneDigits : '';
  const note = $('slotNoteInput').value.trim();
  const priceVal = $('slotPriceInput').value;
  const price = priceVal ? Number(priceVal) : null;
  const draft = state.slotDraft || {};
  const date = draft.date || state.scheduleDate;
  if (!date) {
    uiCloseLayer('slotFormModal');
    return;
  }
  if (!state.scheduleDays[date]) state.scheduleDays[date] = { isDayOff: false, slots: [] };
  if (draft.slotId) {
    const slot = state.scheduleDays[date].slots.find((s) => s.id === draft.slotId);
    if (!slot) {
      uiCloseLayer('slotFormModal');
      return;
    }
    slot.time = time;
    slot.note = note;
    slot.phone = phone;
    slot.price = price;
    slot.hasOzone = OZONE_RE.test(`${slot.rawText || ''} ${note}`);
  } else {
    const { matched, method } = matchSlotDogs('', note, phone);
    const isPhoneMatch = method === 'phone';
    state.scheduleDays[date].slots.push({
      id: uid('slot'),
      time,
      rawText: '',
      note,
      phone,
      price,
      hasOzone: OZONE_RE.test(note),
      dogId: isPhoneMatch ? matched[0]?.id || null : null,
      confirmedDogIds: isPhoneMatch ? matched.map((d) => d.id) : [],
      suggestedDogIds: isPhoneMatch ? [] : matched.map((d) => d.id)
    });
  }
  await saveScheduleDays();
  uiCloseLayer('slotFormModal');
  renderScheduleView();
}

async function deleteSlot(date, slotId) {
  const day = state.scheduleDays[date];
  if (!day) return;
  if (!(await confirmAsync('Удалить слот из графика?'))) return;
  day.slots = day.slots.filter((s) => s.id !== slotId);
  if (!day.slots.length && !day.isDayOff) delete state.scheduleDays[date];
  await saveScheduleDays();
  renderScheduleView();
}

async function toggleDayOff(date) {
  if (!date) return;
  if (!state.scheduleDays[date]) state.scheduleDays[date] = { isDayOff: false, slots: [] };
  const day = state.scheduleDays[date];
  day.isDayOff = !day.isDayOff;
  if (!day.isDayOff && !day.slots.length) delete state.scheduleDays[date];
  await saveScheduleDays();
  renderScheduleView();
}

function openBindDogModal(date, slotId) {
  state.bindSlot = { date, slotId };
  $('bindDogSearch').value = '';
  renderBindDogList();
  openLayer('bindDogModal');
}

function renderBindDogList() {
  const q = ($('bindDogSearch').value || '').toLowerCase().trim();
  const slot = state.scheduleDays[state.bindSlot?.date]?.slots.find((s) => s.id === state.bindSlot?.slotId);
  const list = state.dogs
    .filter((d) => {
      if (!q) return true;
      const hay = `${d.name} ${d.breed || ''} ${d.ownerName || ''} ${d.ownerPhone || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  $('bindDogList').innerHTML = `
    <button type="button" class="bind-dog-row ${slot && !slot.dogId ? 'current' : ''}" data-bind-dog-id="">
      <span class="bind-dog-name">— Не привязывать</span>
    </button>
    ${list
      .map(
        (d) => `
      <button type="button" class="bind-dog-row ${slot?.confirmedDogIds?.includes(d.id) ? 'current' : ''}" data-bind-dog-id="${d.id}">
        <span class="bind-dog-name">${escapeHtml(d.name)}${dogHasAttention(d) ? ' ⚠️' : ''}</span>
        <span class="bind-dog-meta">${escapeHtml([d.breed, d.ownerName].filter(Boolean).join(' • '))}</span>
      </button>`
      )
      .join('')}`;
}

function handleBindDogClick(e) {
  const row = e.target.closest('[data-bind-dog-id]');
  if (!row) return;
  const { date, slotId } = state.bindSlot || {};
  const slot = state.scheduleDays[date]?.slots.find((s) => s.id === slotId);
  if (!slot) {
    uiCloseLayer('bindDogModal');
    return;
  }
  const dogId = row.dataset.bindDogId || null;
  if (!dogId) {
    slot.confirmedDogIds = [];
    slot.suggestedDogIds = [];
    slot.dogId = null;
    saveScheduleDays();
    uiCloseLayer('bindDogModal');
    renderScheduleView();
    showToast('Привязка снята');
    return;
  }
  if (!slot.confirmedDogIds.includes(dogId)) slot.confirmedDogIds.push(dogId);
  slot.suggestedDogIds = (slot.suggestedDogIds || []).filter((id) => id !== dogId);
  slot.dogId = slot.confirmedDogIds[0] || null;
  saveScheduleDays();
  uiCloseLayer('bindDogModal');
  renderScheduleView();
  showToast('Собака привязана');
}

function handleScheduleClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn || !$('scheduleView').contains(btn)) return;
  e.stopPropagation();
  const act = btn.dataset.act;
  if (act === 'sched-prev') {
    state.scheduleDate = shiftDate(state.scheduleDate, -1);
    renderScheduleView();
    return;
  }
  if (act === 'sched-next') {
    state.scheduleDate = shiftDate(state.scheduleDate, 1);
    renderScheduleView();
    return;
  }
  if (act === 'sched-today') {
    state.scheduleDate = todayISO();
    renderScheduleView();
    return;
  }
  if (act === 'sched-tomorrow') {
    state.scheduleDate = shiftDate(todayISO(), 1);
    renderScheduleView();
    return;
  }
  if (act === 'sched-date') {
    state.scheduleDate = btn.dataset.date || state.scheduleDate;
    renderScheduleView();
    return;
  }
  if (act === 'sched-import') {
    openScheduleImport();
    return;
  }
  if (act === 'sched-dayoff') {
    toggleDayOff(state.scheduleDate);
    return;
  }
  if (act === 'sched-addslot') {
    openSlotForm(state.scheduleDate, null);
    return;
  }
  const date = btn.dataset.date || state.scheduleDate;
  const day = state.scheduleDays[date];
  const slot = day?.slots.find((s) => s.id === btn.dataset.slotId);
  if (act === 'slot-del' && slot) {
    deleteSlot(date, btn.dataset.slotId);
    return;
  }
  if (act === 'slot-edit' && slot) {
    openSlotForm(date, slot);
    return;
  }
  if (act === 'slot-bind' && slot) {
    openBindDogModal(date, btn.dataset.slotId);
    return;
  }
  if (act === 'slot-adddog' && slot) {
    const draft = extractDogDraftFromSlot(slot);
    openDogForm(null, {
      name: draft.name || '',
      breed: draft.breed || '',
      phone: draft.ownerPhone || '',
      note: [slot.rawText, slot.note].filter(Boolean).join(' '),
      slotRef: { date, slotId: slot.id }
    });
    return;
  }
  if (act === 'dog-plate') {
    openDossier(btn.dataset.dogId);
    return;
  }
  if (act === 'plate-unbind' && slot) {
    const dogId = btn.dataset.dogId;
    slot.confirmedDogIds = (slot.confirmedDogIds || []).filter((id) => id !== dogId);
    slot.dogId = slot.confirmedDogIds[0] || null;
    saveScheduleDays();
    renderScheduleView();
    showToast('Собака отвязана');
    return;
  }
  if (act === 'plate-confirm' && slot) {
    const dogId = btn.dataset.dogId;
    slot.suggestedDogIds = (slot.suggestedDogIds || []).filter((id) => id !== dogId);
    if (!slot.confirmedDogIds.includes(dogId)) slot.confirmedDogIds.push(dogId);
    slot.dogId = slot.confirmedDogIds[0] || null;
    saveScheduleDays();
    renderScheduleView();
    showToast('Привязка подтверждена');
    return;
  }
  if (act === 'plate-reject' && slot) {
    const dogId = btn.dataset.dogId;
    slot.suggestedDogIds = (slot.suggestedDogIds || []).filter((id) => id !== dogId);
    saveScheduleDays();
    renderScheduleView();
    return;
  }
  if (act === 'slot-visit' && slot) {
    openVisitForm(btn.dataset.dogId || slot.dogId, null, { date, price: slot.price, ozone: slot.hasOzone === true });
  }
}

// Settings / Backup Tab
function renderSettingsTab() {
  const backupState = getBackupState();
  const lastBackupText = backupState.lastBackupAt
    ? `Последняя копия: ${formatDateTimeRu(backupState.lastBackupAt)}`
    : 'Резервная копия ещё не создавалась';
  $('settingsContent').innerHTML = `
    <div class="settings-card">
      <h3>💾 Резервная копия (JSON)</h3>
      <p class="backup-meta">${lastBackupText}</p>
      <p>Все карточки, фото и визиты хранятся локально в памяти телефона. Рекомендуем периодически сохранять файл копии, чтобы не потерять базу при смене телефона или очистке браузера.</p>
      <button id="exportBackupBtn" class="btn btn-primary" type="button">Скачать резервную копию</button>
      <label for="importBackupInput" class="btn btn-secondary" style="cursor:pointer;">Загрузить из файла (восстановить)</label>
      <input id="importBackupInput" type="file" accept="application/json,.json" class="hidden">
    </div>

    <div class="settings-card">
      <h3>📱 Установка на телефон</h3>
      <p><strong>iPhone (Safari):</strong> нажмите «Поделиться» (квадрат со стрелкой) → «На экран „Домой“».<br><strong>Android (Chrome):</strong> нажмите меню «⋮» → «Добавить на гл. экран» / «Установить приложение».</p>
    </div>

    <div class="settings-card">
      <h3>🧪 Демо-данные и очистка</h3>
      <p>Можно загрузить 3 тестовых досье для проверки интерфейса или полностью очистить базу.</p>
      <button id="settingsDemoBtn" class="btn btn-secondary" type="button">Добавить 3 демо-питомца</button>
      <button id="clearAllBtn" class="btn btn-danger-outline" type="button">Очистить всю базу</button>
    </div>
  `;

  $('exportBackupBtn').addEventListener('click', () => exportBackupToFile());

  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const replace = await confirmAsync('Заменить текущую базу данными из файла?\n\n«Заменить» — полная замена, «Объединить» — добавить к текущей.', 'Заменить', 'Объединить');
      const res = await importAllData(json, replace);
      markBackupDone();
      showToast(`Загружено: ${res.dogsCount} пит., ${res.visitsCount} виз.`);
      await loadAll();
    } catch (err) {
      alert(`Ошибка импорта: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  $('settingsDemoBtn').addEventListener('click', loadDemoData);
  $('clearAllBtn').addEventListener('click', async () => {
    if (!(await confirmAsync('Точно удалить ВСЕ карточки собак и историю визитов? Это действие необратимо.', 'Удалить всё'))) return;
    await clearAllData();
    showToast('База очищена');
    await loadAll();
  });

  // Восстановление последней активной вкладки
  const savedTab = localStorage.getItem('groomActiveTab');
  if (savedTab && savedTab !== 'dogs') {
    const savedBtn = document.querySelector(`.nav-item[data-tab="${savedTab}"]`);
    if (savedBtn) savedBtn.click();
  }
}

async function loadDemoData() {
  const today = todayISO();
  const demoDogs = [
    {
      id: uid('dog'),
      name: 'Арчи',
      breed: 'Померанский шпиц',
      weight: '3.2',
      age: '3 года',
      gender: 'Мальчик',
      birthDate: birthDateMonthsAgo(36),
      photo: null,
      ownerName: 'Анна',
      ownerPhone: '+7 916 555-12-34',
      ownerMessenger: '@anna_spitz',
      behaviorTags: ['Боится фена', 'Любит лакомства'],
      behaviorNotes: 'Нервничает при сушке мордочки, лучше начинать с минимальной скорости фена и давать вкусняшку.',
      groomingPrefs: 'Не стричь слишком коротко! Подравнять контуры ножницами, лапки «кошачьи».',
      visitIntervalWeeks: 4,
      nextVisitDate: addWeeksISO(today, -1),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: uid('dog'),
      name: 'Луна',
      breed: 'Мальтипу',
      weight: '4.8',
      age: '1.5 года',
      gender: 'Девочка',
      birthDate: birthDateMonthsAgo(18),
      photo: null,
      ownerName: 'Дмитрий',
      ownerPhone: '+7 903 777-88-99',
      ownerMessenger: '@dmitry_m',
      behaviorTags: ['Спокойный', 'Любит лакомства'],
      behaviorNotes: 'Идеально стоит на столе, но быстро образуются колтуны за ушами и в подмышках.',
      groomingPrefs: 'Корпус 9мм, мордочка «мишка», бальзам с шёлком.',
      visitIntervalWeeks: 6,
      nextVisitDate: addWeeksISO(today, 0),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    {
      id: uid('dog'),
      name: 'Тайсон',
      breed: 'Джек-рассел-терьер',
      weight: '7.5',
      age: '5 лет',
      gender: 'Мальчик',
      birthDate: birthDateMonthsAgo(60),
      photo: null,
      ownerName: 'Марина',
      ownerPhone: '+7 926 111-22-33',
      ownerMessenger: '',
      behaviorTags: ['Кусается', 'Боится когтереза', 'Нужен намордник'],
      behaviorNotes: 'При стрижке когтей обязательно надевать мягкий намордник. На передних лапах старая травма пальца — аккуратно!',
      groomingPrefs: 'Экспресс-линька + гигиена + когти.',
      visitIntervalWeeks: 8,
      nextVisitDate: addWeeksISO(today, 3),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  ];

  for (const d of demoDogs) {
    await saveDog(d);
    await saveVisit({
      id: uid('vis'),
      dogId: d.id,
      date: addWeeksISO(today, -4),
      price: d.name === 'Тайсон' ? 2200 : 3000,
      procedures: d.name === 'Тайсон' ? ['Вычес / Экспресс-линька', 'Когти'] : ['Комплекс'],
      notes: 'Прошлый визит прошёл по плану.',
      createdAt: new Date().toISOString()
    });
  }
  showToast('Загружены 3 демо-питомца');
  await loadAll();
}

// Свайп вниз закрывает модалки-шторки (как в нативных приложениях).
// Тач, начавшийся на интерактивном элементе, не считается; если скроллируемый
// контент уже прокручен вниз — свайп это скролл, а не закрытие.
function isScrolledFromTop(el) {
  let node = el;
  while (node && node !== document.body) {
    if (node.scrollHeight > node.clientHeight + 4 && node.scrollTop > 2) return true;
    node = node.parentElement;
  }
  return false;
}

// Тактильное закрытие шторок: модалка следует за пальцем вниз, как нативный bottom-sheet.
// Жест активируется при движении вниз, если тач начался в шапке или прокручиваемая область
// стоит в начале; вертикальный скролл внутри модалки остаётся нативным.
function bindModalSheetSwipe() {
  document.querySelectorAll('.modal > .modal-sheet').forEach((sheet) => {
    const modal = sheet.closest('.modal');
    if (!modal) return;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let isDragging = false;
    let fromHeader = false;
    let lastOffset = 0;

    const findScrollEl = (target) => {
      let node = target;
      while (node && node !== document.body) {
        if (node.scrollHeight > node.clientHeight + 4) return node;
        node = node.parentElement;
      }
      return null;
    };

    sheet.addEventListener('touchstart', (e) => {
      if (!e.touches.length || isDragging) return;
      if (e.target.closest('input, textarea, select')) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
      fromHeader = Boolean(e.target.closest('.sheet-header'));
      lastOffset = 0;
    }, { passive: true });

    sheet.addEventListener('touchmove', (e) => {
      if (!e.touches.length) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!isDragging) {
        if (dy <= 8 || Math.abs(dy) <= Math.abs(dx) * 1.2) return;
        const sc = fromHeader ? null : findScrollEl(e.target);
        if (sc && sc.scrollTop > 0) return;
        isDragging = true;
        sheet.style.transition = 'none';
      }
      e.preventDefault();
      lastOffset = Math.max(0, dy);
      sheet.style.transform = `translate3d(0, ${lastOffset}px, 0)`;
      const h = sheet.clientHeight || 1;
      modal.style.opacity = Math.max(0, 1 - lastOffset / (h * 0.9)).toFixed(3);
    }, { passive: false });

    const releaseDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      const offset = lastOffset;
      lastOffset = 0;
      sheet.style.transition = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
      if (e.type === 'touchcancel') {
        sheet.style.transform = 'translate3d(0, 0, 0)';
        modal.style.opacity = '';
        return;
      }
      const touch = e.changedTouches && e.changedTouches[0];
      const dx = touch ? touch.clientX - startX : 0;
      const dyTotal = touch ? touch.clientY - startY : offset;
      const velocity = offset / Math.max(1, Date.now() - startTime);
      if (offset > 110 || velocity > 0.55) {
        sheet.style.transform = 'translate3d(0, 100%, 0)';
        modal.style.opacity = '0';
        setTimeout(() => {
          sheet.style.transform = '';
          sheet.style.transition = '';
          modal.style.opacity = '';
          if (!modal.classList.contains('hidden')) uiCloseLayer(modal.id);
        }, 240);
      } else {
        sheet.style.transform = 'translate3d(0, 0, 0)';
        modal.style.opacity = '';
      }
    };
    sheet.addEventListener('touchend', releaseDrag, { passive: true });
    sheet.addEventListener('touchcancel', releaseDrag, { passive: true });
  });
}

// Event Wiring
function setupEvents() {
  // Bottom Nav
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.activeTab = tab;
      try { localStorage.setItem('groomActiveTab', tab); } catch (err) {}
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
      updateHeader();
    });
  });

  // Search (Dogs & Visits)
  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    $('clearSearchBtn').classList.toggle('hidden', !state.searchQuery);
    renderDogsList();
  });

  $('clearSearchBtn').addEventListener('click', () => {
    state.searchQuery = '';
    $('searchInput').value = '';
    $('clearSearchBtn').classList.add('hidden');
    renderDogsList();
  });

  $('visitsSearchInput').addEventListener('input', (e) => {
    state.visitsSearchQuery = e.target.value;
    $('clearVisitsSearchBtn').classList.toggle('hidden', !state.visitsSearchQuery);
    renderRemindersTab();
  });

  $('clearVisitsSearchBtn').addEventListener('click', () => {
    state.visitsSearchQuery = '';
    $('visitsSearchInput').value = '';
    $('clearVisitsSearchBtn').classList.add('hidden');
    renderRemindersTab();
  });

  // === График ===
  $('scheduleSeg').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scheduleView = btn.dataset.schedView;
      applyRemindersMode();
    });
  });
  $('scheduleView').addEventListener('click', handleScheduleClick);
  $('scheduleImportInput').addEventListener('input', updateScheduleImportPreview);
  $('schedulePasteBtn').addEventListener('click', pasteScheduleFromClipboard);
  $('scheduleClearBtn').addEventListener('click', () => {
    $('scheduleImportInput').value = '';
    updateScheduleImportPreview();
  });
  $('scheduleImportCloseBtn').addEventListener('click', () => uiCloseLayer('scheduleImportModal'));
  $('scheduleImportSaveBtn').addEventListener('click', handleScheduleImport);
  $('slotFormCloseBtn').addEventListener('click', () => uiCloseLayer('slotFormModal'));
  $('slotFormSaveBtn').addEventListener('click', handleSaveSlot);
  $('bindDogCloseBtn').addEventListener('click', () => uiCloseLayer('bindDogModal'));
  $('bindDogSearch').addEventListener('input', renderBindDogList);
  $('bindDogList').addEventListener('click', handleBindDogClick);

  // Confirm modal
  $('confirmOkBtn').addEventListener('click', () => {
    const cb = confirmOkCb;
    confirmOkCb = null;
    confirmCancelCb = null;
    uiCloseLayer('confirmModal');
    if (cb) cb();
  });
  $('confirmCancelBtn').addEventListener('click', () => {
    const cb = confirmCancelCb;
    confirmOkCb = null;
    confirmCancelCb = null;
    uiCloseLayer('confirmModal');
    if (cb) cb();
  });

  bindModalSheetSwipe();

  // Filters
  $('filterBar').querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeFilter = chip.dataset.filter;
      $('filterBar').querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderDogsList();
    });
  });

  // Add buttons
  $('headerAddBtn').addEventListener('click', () => openDogForm(null));
  $('emptyAddBtn').addEventListener('click', () => openDogForm(null));
  $('emptyDemoBtn').addEventListener('click', loadDemoData);

  // Закрытие модалок по клику на затемнённый фон (оверлей)
  const bindOverlayClose = (modalId) => {
    const modal = $(modalId);
    modal.addEventListener('click', (e) => {
      if (e.target !== modal) return;
      uiCloseLayer(modalId);
    });
  };
  bindOverlayClose('dossierModal');
  bindOverlayClose('dogFormModal');
  bindOverlayClose('visitFormModal');

  // Enter в форме сохраняет карточку/визит, а не перезагружает страницу
  $('dogForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSaveDog();
  });
  $('visitForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSaveVisit();
  });

  // Dossier Modal
  $('dossierCloseBtn').addEventListener('click', () => {
    uiCloseLayer('dossierModal');
  });

  $('dossierEditBtn').addEventListener('click', () => {
    const dog = state.dogs.find((d) => d.id === state.currentDossierDogId);
    if (dog) openDogForm(dog);
  });

  // Dog Form Modal
  $('dogFormCloseBtn').addEventListener('click', () => $('dogFormModal').classList.add('hidden'));
  $('dogFormSaveBtn').addEventListener('click', handleSaveDog);

  $('dogPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file);
      updatePhotoPreview(compressed);
    } catch {
      showToast('Не удалось обработать фото');
    } finally {
      e.target.value = '';
    }
  });

  $('removePhotoBtn').addEventListener('click', () => updatePhotoPreview(null));

  $('addCustomTagBtn').addEventListener('click', async () => {
    const val = $('customTagInput').value.trim();
    if (!val) return;
    if (!state.customTags.includes(val) && !DEFAULT_BEHAVIOR_TAGS.some((t) => t.label === val)) {
      state.customTags.push(val);
      await setSetting('customBehaviorTags', state.customTags);
    }
    if (!state.selectedTags.includes(val)) {
      state.selectedTags.push(val);
    }
    $('customTagInput').value = '';
    renderBehaviorPicker();
  });

  $('addCustomProcBtn').addEventListener('click', async () => {
    const val = $('visitCustomProcInput').value.trim();
    if (!val) return;
    if (!state.customProcedures.includes(val) && !DEFAULT_PROCEDURES.includes(val)) {
      state.customProcedures.push(val);
      await setSetting('customProcedures', state.customProcedures);
    }
    if (!state.selectedProcedures.includes(val)) {
      state.selectedProcedures.push(val);
    }
    $('visitCustomProcInput').value = '';
    renderProceduresPicker();
  });

  $('visitIntervalInput').addEventListener('change', () => {
    const weeks = Number($('visitIntervalInput').value);
    if (weeks > 0 && !$('nextVisitDateInput').value) {
      $('nextVisitDateInput').value = addWeeksISO(todayISO(), weeks);
    }
  });

  $('deleteDogBtn').addEventListener('click', async () => {
    const id = $('dogIdInput').value;
    if (!id) return;
    if (!(await confirmAsync('Удалить карточку этого питомца и всю его историю визитов?'))) return;
    await deleteDogAndVisits(id);
    uiCloseLayer('dogFormModal');
    uiCloseLayer('dossierModal');
    showToast('Карточка удалена');
    await loadAll();
  });

  // Visit Form Modal
  $('visitFormCloseBtn').addEventListener('click', () => $('visitFormModal').classList.add('hidden'));
  $('visitFormSaveBtn').addEventListener('click', handleSaveVisit);

  $('visitPhotosInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const maxPhotos = MAX_VISIT_PHOTOS;
    const remaining = maxPhotos - state.draftVisitPhotos.length;
    if (remaining <= 0) {
      showToast(`Максимум ${maxPhotos} фото на визит`);
      e.target.value = '';
      return;
    }
    const toProcess = files.slice(0, remaining);
    try {
      for (const file of toProcess) {
        const compressed = await compressImage(file);
        state.draftVisitPhotos.push(compressed);
      }
      renderVisitPhotosGrid();
      if (files.length > remaining) {
        showToast(`Добавлено ${remaining} фото (лимит ${maxPhotos})`);
      }
    } catch {
      showToast('Не удалось обработать фото');
    } finally {
      e.target.value = '';
    }
  });
}

// Lightbox Gallery (Swipe & Zoom)
const lightboxState = {
  photos: [],
  index: 0,
  scale: 1,
  tx: 0,
  ty: 0,
  startDist: 0,
  startScale: 1,
  startX: 0,
  startY: 0,
  lastTx: 0,
  lastTy: 0,
  swipeStartX: 0,
  swipeDx: 0,
  isSwiping: false,
  pinchSeen: false,
  lastTapTime: 0
};

// Держим изображение в рамках вьюпорта: панорамирование ограничено краями фото,
// при scale <= 1 сдвиги гарантированно сбрасываются в центр (без «чёрного» фона).
function clampLightboxPan() {
  const img = $('lightboxImg');
  const stage = $('lightboxStage');
  if (!img || !stage) return;
  if (lightboxState.scale <= 1) {
    lightboxState.tx = 0;
    lightboxState.ty = 0;
    return;
  }
  const maxTx = Math.max(0, (img.offsetWidth * lightboxState.scale - stage.clientWidth) / 2);
  const maxTy = Math.max(0, (img.offsetHeight * lightboxState.scale - stage.clientHeight) / 2);
  lightboxState.tx = Math.min(maxTx, Math.max(-maxTx, lightboxState.tx));
  lightboxState.ty = Math.min(maxTy, Math.max(-maxTy, lightboxState.ty));
}

function applyLightboxTransform(instant = false) {
  const img = $('lightboxImg');
  img.classList.toggle('no-transition', instant);
  clampLightboxPan();
  const { scale, tx, ty } = lightboxState;
  const swipeOffset = scale === 1 && lightboxState.isSwiping ? lightboxState.swipeDx : 0;
  img.style.transform = `translate3d(${tx + swipeOffset}px, ${ty}px, 0) scale(${scale})`;
  $('lightboxZoomResetBtn').textContent = `${Math.round(scale * 100)}%`;
}

function resetLightboxZoom() {
  lightboxState.scale = 1;
  lightboxState.tx = 0;
  lightboxState.ty = 0;
  lightboxState.swipeDx = 0;
  lightboxState.isSwiping = false;
  applyLightboxTransform(false);
}

function setLightboxZoom(nextScale) {
  lightboxState.scale = Math.min(4, Math.max(1, nextScale));
  if (lightboxState.scale <= 1) {
    // Возврат к исходному масштабу — всегда строгий центр
    lightboxState.tx = 0;
    lightboxState.ty = 0;
  }
  applyLightboxTransform(false);
}

function renderLightboxSlide() {
  const { photos, index } = lightboxState;
  if (!photos.length) return;
  $('lightboxImg').src = photos[index];
  $('lightboxCounter').textContent = `${index + 1} / ${photos.length}`;
  const multi = photos.length > 1;
  $('lightboxPrevBtn').classList.toggle('hidden', !multi);
  $('lightboxNextBtn').classList.toggle('hidden', !multi);
  $('lightboxDots').innerHTML = multi
    ? photos
        .map(
          (_, i) =>
            `<button type="button" class="lightbox-dot ${i === index ? 'active' : ''}" data-dot-idx="${i}" aria-label="Фото ${i + 1}"></button>`
        )
        .join('')
    : '';
  $('lightboxDots').querySelectorAll('.lightbox-dot').forEach((dot) => {
    dot.addEventListener('click', () => {
      lightboxState.index = Number(dot.dataset.dotIdx);
      resetLightboxZoom();
      renderLightboxSlide();
    });
  });
}

function stepLightbox(delta) {
  const len = lightboxState.photos.length;
  if (len <= 1) return;
  lightboxState.index = (lightboxState.index + delta + len) % len;
  resetLightboxZoom();
  renderLightboxSlide();
}

function openLightbox(photos, startIndex = 0) {
  lightboxState.photos = Array.isArray(photos) ? photos.filter(Boolean) : [];
  if (!lightboxState.photos.length) return;
  lightboxState.index = Math.max(0, Math.min(startIndex, lightboxState.photos.length - 1));
  resetLightboxZoom();
  renderLightboxSlide();
  openLayer('photoLightbox');
}

function closeLightbox() {
  uiCloseLayer('photoLightbox');
}

function setupLightboxEvents() {
  $('lightboxCloseBtn').addEventListener('click', closeLightbox);
  $('lightboxPrevBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(-1);
  });
  $('lightboxNextBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(1);
  });
  $('lightboxZoomInBtn').addEventListener('click', () => setLightboxZoom(lightboxState.scale + 0.5));
  $('lightboxZoomOutBtn').addEventListener('click', () => setLightboxZoom(lightboxState.scale - 0.5));
  $('lightboxZoomResetBtn').addEventListener('click', resetLightboxZoom);

  const stage = $('lightboxStage');

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.25 : -0.25;
    setLightboxZoom(lightboxState.scale + delta);
  }, { passive: false });

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      lightboxState.isSwiping = false;
      lightboxState.swipeDx = 0;
      lightboxState.pinchSeen = true;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      lightboxState.startDist = Math.hypot(dx, dy);
      lightboxState.startScale = lightboxState.scale;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lightboxState.lastTapTime < 280) {
        // Double-tap to toggle zoom
        setLightboxZoom(lightboxState.scale > 1.1 ? 1 : 2.5);
        lightboxState.lastTapTime = 0;
        return;
      }
      lightboxState.lastTapTime = now;

      if (lightboxState.scale > 1) {
        lightboxState.startX = e.touches[0].clientX;
        lightboxState.startY = e.touches[0].clientY;
        lightboxState.lastTx = lightboxState.tx;
        lightboxState.lastTy = lightboxState.ty;
      } else {
        lightboxState.swipeStartX = e.touches[0].clientX;
        lightboxState.swipeDx = 0;
        lightboxState.isSwiping = true;
      }
    }
  }, { passive: true });

  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && lightboxState.startDist > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      lightboxState.scale = Math.min(4, Math.max(1, lightboxState.startScale * (dist / lightboxState.startDist)));
      if (lightboxState.scale <= 1) {
        lightboxState.tx = 0;
        lightboxState.ty = 0;
      }
      applyLightboxTransform(true);
    } else if (e.touches.length === 1) {
      if (lightboxState.scale > 1) {
        e.preventDefault();
        lightboxState.tx = lightboxState.lastTx + (e.touches[0].clientX - lightboxState.startX);
        lightboxState.ty = lightboxState.lastTy + (e.touches[0].clientY - lightboxState.startY);
        applyLightboxTransform(true);
      } else if (lightboxState.isSwiping) {
        lightboxState.swipeDx = e.touches[0].clientX - lightboxState.swipeStartX;
        applyLightboxTransform(true);
      }
    }
  }, { passive: false });

  stage.addEventListener('touchend', (e) => {
    if (e.touches.length < 2) {
      lightboxState.startDist = 0;
    }
    if (e.touches.length === 0) {
      // Жест завершён: если в нём был pinch — свайп не срабатывает
      if (lightboxState.pinchSeen) {
        lightboxState.pinchSeen = false;
        lightboxState.isSwiping = false;
        lightboxState.swipeDx = 0;
        applyLightboxTransform(false);
        return;
      }
      lightboxState.pinchSeen = false;
    }
    if (lightboxState.isSwiping && e.touches.length === 0) {
      const dx = lightboxState.swipeDx;
      lightboxState.isSwiping = false;
      lightboxState.swipeDx = 0;
      if (Math.abs(dx) > 60 && lightboxState.photos.length > 1) {
        stepLightbox(dx < 0 ? 1 : -1);
      } else {
        applyLightboxTransform(false);
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if ($('photoLightbox').classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') stepLightbox(-1);
    else if (e.key === 'ArrowRight') stepLightbox(1);
  });
}

// --- Пошаговая навигация «Назад»: открытые слои (модалки, карточка, галерея) ---
// При открытии слой пушится в history.pushState, системная кнопка «Назад»
// закрывает верхний слой (popstate), а ручное закрытие «съедает» одно состояние.
const layerStack = []; // 'dossierModal' | 'dogFormModal' | 'visitFormModal' | 'photoLightbox'
let pushedStates = 0; // сколько состояний мы добавили через pushState
let ignorePopstate = 0; // сколько popstate ожидается после собственного history.back()

function closeLayerOnly(id) {
  $(id).classList.add('hidden');
  if (id === 'dossierModal') state.currentDossierDogId = null;
  if (id === 'photoLightbox') resetLightboxZoom();
}

// Своя шторка подтверждения вместо системного confirm(): две кнопки, промис.
let confirmOkCb = null;
let confirmCancelCb = null;

function confirmAsync(message, okLabel = 'Удалить', cancelLabel = 'Отмена') {
  return new Promise((resolve) => {
    $('confirmText').textContent = message;
    $('confirmOkBtn').textContent = okLabel;
    $('confirmCancelBtn').textContent = cancelLabel;
    confirmOkCb = () => resolve(true);
    confirmCancelCb = () => resolve(false);
    openLayer('confirmModal');
  });
}

function openLayer(id) {
  layerStack.push(id);
  const el = $(id);
  if (el) {
    const sheet = el.querySelector('.modal-sheet');
    if (sheet) {
      sheet.style.transform = '';
      sheet.style.transition = '';
    }
    el.style.opacity = '';
    el.classList.remove('hidden');
  }
  try {
    history.pushState({ groomLayer: true }, '');
    pushedStates++;
  } catch (err) {}
}

function uiCloseLayer(id) {
  const idx = layerStack.lastIndexOf(id);
  if (idx !== -1) layerStack.splice(idx, 1);
  closeLayerOnly(id);
  if (pushedStates > 0) {
    pushedStates--;
    ignorePopstate++;
    try {
      history.back();
    } catch (err) {
      ignorePopstate = 0;
    }
  }
}

window.addEventListener('popstate', () => {
  if (ignorePopstate > 0) {
    ignorePopstate--;
    return;
  }
  if (pushedStates > 0) pushedStates = Math.max(0, pushedStates - 1);
  const top = layerStack.pop();
  if (top) closeLayerOnly(top);
});

// Register Service Worker with automatic update & IndexedDB preservation
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  });
}

setupLightboxEvents();
setupEvents();
loadAll();
