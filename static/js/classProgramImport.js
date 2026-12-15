// Class program import: turns a spreadsheet or a photo of a class program into
// a draft the teacher reviews before anything is saved.
//
//   readClassProgramFile(file) -> grid of cells (+ photo quality info)
//   extractClassProgram(grid, teacher) -> draft (details, timetable, loads, and
//       which subjects carry the teacher's name: classProgramTeachers.js)
//   openClassProgramReview()   -> teacher edits the draft, then saves or cancels

const SPREADSHEET_EXTENSIONS = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv'];
const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const DAY_LABELS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri' };
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

// Photo quality thresholds. Sharpness is the variance of the Laplacian on a
// grayscale copy scaled to ANALYSIS_SIZE on its long side.
const ANALYSIS_SIZE = 1200;
const MIN_SHORT_SIDE = 900;
const MIN_SHARPNESS = 80;
const MIN_BRIGHTNESS = 70;
const MAX_BRIGHTNESS = 240;
const MIN_MEAN_CONFIDENCE = 70;
const LOW_WORD_CONFIDENCE = 60;

function fileExtension(file) {
    return (file?.name || '').split('.').pop().toLowerCase();
}

window.classProgramFileKind = function (file) {
    const ext = fileExtension(file);
    if (SPREADSHEET_EXTENSIONS.includes(ext)) return 'spreadsheet';
    if (PHOTO_EXTENSIONS.includes(ext)) return 'photo';
    return null;
};

window.classProgramUnsupportedMessage = function (file) {
    const ext = fileExtension(file);
    if (ext === 'heic' || ext === 'heif') {
        return 'iPhone HEIC photos can\'t be read here. Change the camera format to "Most Compatible" or send the photo as JPG, then try again.';
    }
    return 'This file type isn\'t supported. Use a spreadsheet (.xlsx, .xls, .ods or .csv) or a clear photo (.jpg or .png). For PDF or Word files, export the class program to Excel or take a photo of the printed copy.';
};

function cellText(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

const normaliseSchoolYear = (text) => window.normaliseSchoolYear(text);


function looksLikeTime(text) {
    return /\d/.test(text) && /[:.\-–]/.test(text);
}

// "7.30 – 8.30" -> "7:30 - 8:30", the form parseTimeToMinutes reads.
function normaliseTime(text) {
    return cellText(text).replace(/(\d)\.(\d{2})/g, '$1:$2').replace(/\s*[–—]\s*/g, ' - ');
}

// ---------------------------------------------------------------- spreadsheets

function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('The file could not be read.'));
        reader.readAsArrayBuffer(file);
    });
}

// Merged cells only hold their value in the top-left cell. Copy it into the
// rest of the range so a subject merged across Mon–Fri fills every day.
function fillMergedCells(rows, merges) {
    (merges || []).forEach(({ s, e }) => {
        const value = rows[s.r]?.[s.c];
        if (value === undefined || value === '') return;
        for (let r = s.r; r <= e.r; r++) {
            rows[r] = rows[r] || [];
            for (let c = s.c; c <= e.c; c++) {
                if (rows[r][c] === undefined || rows[r][c] === '') rows[r][c] = value;
            }
        }
    });
    return rows;
}

async function readSpreadsheet(file) {
    if (typeof XLSX === 'undefined') {
        throw new Error('The spreadsheet reader is unavailable. Refresh the page and try again.');
    }
    const workbook = XLSX.read(new Uint8Array(await readFileAsArrayBuffer(file)), { type: 'array' });
    const templateSheet = workbook.SheetNames.find((name) => name.toLowerCase() === 'workload data');
    const sheet = workbook.Sheets[templateSheet || workbook.SheetNames[0]];
    // raw: false returns the text Excel displays, so time cells read "7:30 AM"
    // rather than a day fraction.
    const rows = fillMergedCells(XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false }), sheet['!merges']);
    return {
        rows: Array.from(rows, (row) => (row || []).map(cellText)),
        // With line breaks kept: a teacher's name is often the cell's second line.
        lineRows: Array.from(rows, (row) => (row || []).map((cell) => String(cell ?? ''))),
        isWorkloadTemplate: Boolean(templateSheet),
        quality: null
    };
}

// ---------------------------------------------------------------------- photos

function loadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => resolve({ img, url });
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('The photo could not be opened. Try a JPG or PNG.'));
        };
        img.src = url;
    });
}

function drawScaled(img, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
}

function measurePhotoQuality(img) {
    const canvas = drawScaled(img, ANALYSIS_SIZE);
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;

    const gray = new Float32Array(width * height);
    let brightnessSum = 0;
    for (let i = 0; i < gray.length; i++) {
        const value = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
        gray[i] = value;
        brightnessSum += value;
    }

    let sum = 0;
    let sumSquares = 0;
    let count = 0;
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            const laplacian = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
            sum += laplacian;
            sumSquares += laplacian * laplacian;
            count++;
        }
    }
    const mean = sum / (count || 1);

    return {
        shortSide: Math.min(img.naturalWidth, img.naturalHeight),
        sharpness: sumSquares / (count || 1) - mean * mean,
        brightness: brightnessSum / gray.length
    };
}

function photoProblems(quality) {
    const problems = [];
    if (quality.sharpness < MIN_SHARPNESS) problems.push('blurry');
    if (quality.brightness < MIN_BRIGHTNESS) problems.push('too dark');
    if (quality.brightness > MAX_BRIGHTNESS) problems.push('washed out');
    if (quality.shortSide < MIN_SHORT_SIDE) problems.push('low resolution');
    if (quality.meanConfidence !== undefined && quality.meanConfidence < MIN_MEAN_CONFIDENCE) {
        problems.push('hard to read');
    }
    return problems;
}

function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = TESSERACT_URL;
        script.onload = () => resolve(window.Tesseract);
        script.onerror = () => reject(new Error('The photo reader could not be loaded. Check your internet connection and try again.'));
        document.head.appendChild(script);
    });
}

function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

// Groups OCR words into lines, then splits each line into cells wherever the
// gap between words is wider than a normal space.
function wordsToLines(words) {
    const wordHeight = median(words.map((w) => w.bbox.y1 - w.bbox.y0)) || 10;
    const sorted = [...words].sort((a, b) => (a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1));

    const lines = [];
    sorted.forEach((word) => {
        const centre = (word.bbox.y0 + word.bbox.y1) / 2;
        const line = lines[lines.length - 1];
        if (line && Math.abs(centre - line.centre) < wordHeight * 0.6) {
            line.words.push(word);
            line.centre = (line.centre * (line.words.length - 1) + centre) / line.words.length;
        } else {
            lines.push({ centre, words: [word] });
        }
    });

    return lines.map((line) => {
        const cells = [];
        line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0).forEach((word) => {
            const cell = cells[cells.length - 1];
            if (cell && word.bbox.x0 - cell.x1 < wordHeight * 1.2) {
                cell.text += ` ${word.text}`;
                cell.x1 = word.bbox.x1;
                cell.confidence = Math.min(cell.confidence, word.confidence);
            } else {
                cells.push({ text: word.text, x0: word.bbox.x0, x1: word.bbox.x1, confidence: word.confidence });
            }
        });
        return cells;
    });
}

function headerColumnKey(text) {
    const lower = text.toLowerCase();
    if (/teacher|guro/.test(lower) && !/advis/.test(lower)) return 'teacher';
    if (/min|allot/.test(lower)) return 'min';
    if (/^time/.test(lower)) return 'time';
    return DAY_KEYS.find((day) => lower.startsWith(day)) || null;
}

// Rebuilds the timetable as a grid: lines before the header are kept as plain
// cells (for section, room and school year); lines after it are placed into
// the header's columns by position.
function linesToGrid(lines) {
    const headerIndex = lines.findIndex((cells) =>
        cells.filter((cell) => DAY_KEYS.includes(headerColumnKey(cell.text))).length >= 3);
    if (headerIndex < 0) {
        return { rows: lines.map((cells) => cells.map((cell) => cell.text)), lowConfidence: [] };
    }

    const columns = [];
    lines[headerIndex].forEach((cell) => {
        const key = headerColumnKey(cell.text);
        if (key && (key === 'teacher' || !columns.some((column) => column.key === key))) {
            columns.push({ key, centre: (cell.x0 + cell.x1) / 2 });
        }
    });
    if (!columns.some((column) => column.key === 'time')) {
        columns.unshift({ key: 'time', centre: -Infinity });
    }
    columns.sort((a, b) => a.centre - b.centre);

    const rows = lines.slice(0, headerIndex).map((cells) => cells.map((cell) => cell.text));
    rows.push(columns.map((column) => column.key));
    const lowConfidence = rows.map(() => []);

    lines.slice(headerIndex + 1).forEach((cells) => {
        const row = columns.map(() => '');
        const doubtful = columns.map(() => false);
        cells.forEach((cell, cellIndex) => {
            // A cell that spans several column centres (e.g. "RECESS" written
            // across the week) goes into every column it covers.
            let targets = columns
                .map((column, i) => ({ column, i }))
                .filter(({ column }) => column.centre >= cell.x0 && column.centre <= cell.x1)
                .map(({ i }) => i);
            if (!targets.length) {
                const centre = (cell.x0 + cell.x1) / 2;
                let nearest = 0;
                columns.forEach((column, i) => {
                    if (Math.abs(column.centre - centre) < Math.abs(columns[nearest].centre - centre)) nearest = i;
                });
                // The time column has no position when the header lacks "Time";
                // the first cell of a line goes there.
                targets = [columns[0].centre === -Infinity && cellIndex === 0 ? 0 : nearest];
            }
            targets.forEach((i) => {
                row[i] = row[i] ? `${row[i]} ${cell.text}` : cell.text;
                if (cell.confidence < LOW_WORD_CONFIDENCE) doubtful[i] = true;
            });
        });
        rows.push(row);
        lowConfidence.push(doubtful);
    });

    return { rows, lowConfidence };
}

async function readPhoto(file, onProgress) {
    const { img, url } = await loadImage(file);
    try {
        const quality = measurePhotoQuality(img);
        const Tesseract = await loadTesseract();
        const worker = await Tesseract.createWorker('eng', 1, {
            logger: (message) => {
                if (message.status === 'recognizing text' && onProgress) {
                    onProgress(Math.round(message.progress * 100));
                }
            }
        });
        try {
            // Drawing to a canvas applies the photo's EXIF rotation.
            const { data } = await worker.recognize(drawScaled(img, 2500));
            const words = (data.words || []).filter((word) => cellText(word.text));
            quality.meanConfidence = words.length
                ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
                : 0;
            const grid = linesToGrid(wordsToLines(words));
            return { ...grid, isWorkloadTemplate: false, quality };
        } finally {
            await worker.terminate();
        }
    } finally {
        URL.revokeObjectURL(url);
    }
}

window.readClassProgramFile = function (file, onProgress) {
    return window.classProgramFileKind(file) === 'photo' ? readPhoto(file, onProgress) : readSpreadsheet(file);
};

// ------------------------------------------------------------------ extraction

// Finds "Label: value" either inside one cell or as a label cell followed by
// a value cell.
function findLabelledValue(rows, labelPattern, valuePattern = /^(.+)$/) {
    for (const row of rows) {
        for (let i = 0; i < row.length; i++) {
            const match = row[i].match(new RegExp(`^(?:${labelPattern.source})(?![A-Za-z])\\s*[:\\-]?\\s*(.*)$`, 'i'));
            if (!match) continue;
            const inline = match[1].trim();
            const candidate = inline || (row.slice(i + 1).find((cell) => cell) || '');
            const value = candidate.match(valuePattern);
            if (value) return value[1].trim();
        }
    }
    return '';
}

function extractDetails(rows) {
    const allText = rows.map((row) => row.join(' ')).join('\n');
    const gradeSection = allText.match(/Grade\s+\d+\s*[-–]\s*[A-Za-z0-9]+/i);
    const number = (pattern) => parseInt(findLabelledValue(rows, pattern, /^(\d+)/), 10) || null;

    return {
        section: gradeSection ? gradeSection[0].replace(/\s*[-–]\s*/, ' - ') : findLabelledValue(rows, /(?:grade\s*(?:&|and)\s*)?section/),
        room: findLabelledValue(rows, /room|rm\.?/),
        schoolYear: normaliseSchoolYear(allText.match(/(?:school\s+year|s\.?\s?y\.?)\s*[:\-]?\s*(\d{4}\s*[-–]\s*\d{4})/i)?.[1]),
        male: number(/male|boys/),
        female: number(/female|girls/),
        principalName: findLabelledValue(rows, /approved\s+by|principal/, /^([A-Za-z.\s\-]{3,})$/)
    };
}

// Returns the timetable rows, plus where they were found for the name matching.
function extractSchedule(rows, lowConfidence) {
    const headerIndex = rows.findIndex((row) =>
        row.filter((cell) => DAY_KEYS.includes(headerColumnKey(cell))).length >= 3);
    if (headerIndex < 0) return { schedule: [], layout: null };

    const columnOf = {};
    const teacherColumns = [];
    rows[headerIndex].forEach((cell, i) => {
        const key = headerColumnKey(cell);
        if (key === 'teacher') teacherColumns.push(i);
        else if (key && columnOf[key] === undefined) columnOf[key] = i;
    });
    if (columnOf.time === undefined) columnOf.time = 0;

    const schedule = [];
    const rowIndexes = [];
    rows.slice(headerIndex + 1).forEach((row, offset) => {
        const time = normaliseTime(row[columnOf.time]);
        if (!looksLikeTime(time)) return;

        const entry = { time, min: '', doubtful: [] };
        DAY_KEYS.forEach((day) => { entry[day] = columnOf[day] === undefined ? '' : (row[columnOf[day]] || ''); });
        if (DAY_KEYS.every((day) => !entry[day])) return;

        const statedMinutes = parseInt(row[columnOf.min], 10);
        entry.min = statedMinutes > 0 ? statedMinutes : (parseTimeToMinutes(time)?.durationMins || '');

        const flags = lowConfidence?.[headerIndex + 1 + offset] || [];
        Object.entries(columnOf).forEach(([key, column]) => {
            if (flags[column]) entry.doubtful.push(key);
        });
        schedule.push(entry);
        rowIndexes.push(headerIndex + 1 + offset);
    });
    return { schedule, layout: { headerIndex, columnOf, teacherColumns, rowIndexes } };
}

// Workload Data template: one row per subject or duty with its weekly amount.
function parseWorkloadTemplateRows(rows) {
    const headerIndex = rows.findIndex((row) => {
        const values = row.map((value) => value.toLowerCase());
        return values.some((value) => value.includes('subject') || value.includes('duty'))
            && values.some((value) => value === 'type')
            && values.some((value) => value.includes('weekly amount') || value.includes('minutes per week'));
    });
    if (headerIndex < 0) {
        throw new Error('The "Workload Data" sheet needs a header row with Subject/Duty, Grade, Weekly Amount and Type columns.');
    }

    const header = rows[headerIndex];
    const column = (pattern) => header.findIndex((value) => pattern.test(value));
    const subjectIndex = column(/subject|duty/i);
    const gradeIndex = column(/grade|section/i);
    const amountIndex = column(/weekly amount|minutes per week/i);
    const typeIndex = column(/^type$/i);

    const teachingLoads = [];
    const ancillaryDuties = [];
    rows.slice(headerIndex + 1).forEach((row, offset) => {
        const title = row[subjectIndex] || '';
        const amount = parseFloat(row[amountIndex]) || 0;
        const type = (row[typeIndex] || '').toLowerCase();
        if (!title && !row[amountIndex] && !type) return;
        if (!title || amount <= 0 || !['teaching', 'ancillary'].includes(type)) {
            throw new Error(`Workload Data row ${headerIndex + offset + 2} is incomplete. Enter a subject or duty, a positive weekly amount, and Type as Teaching or Ancillary.`);
        }
        if (type === 'ancillary') {
            ancillaryDuties.push({ duty_title: title, hours_per_week: amount });
        } else {
            teachingLoads.push({ subject_category: title, grade_level: row[gradeIndex] || '', minutes_per_week: Math.round(amount) });
        }
    });
    return { teachingLoads, ancillaryDuties };
}

// teacher: { first, last } from the profile, to find the subjects they teach.
window.extractClassProgram = function ({ rows, lineRows, lowConfidence, isWorkloadTemplate }, teacher = null) {
    const { schedule, layout } = isWorkloadTemplate ? { schedule: [], layout: null } : extractSchedule(rows, lowConfidence);
    const details = extractDetails(rows);
    const teacherMatch = teacher && layout
        ? window.matchClassProgramTeacher({
            ...layout,
            rows: lineRows || rows,
            schedule,
            hasSection: Boolean(details.section),
            timeOf: (row) => normaliseTime(row[layout.columnOf.time])
        }, teacher)
        : null;
    const draft = {
        ...details,
        scheduleMatrix: schedule,
        teacherMatch,
        isWorkloadTemplate,
        templateLoads: null,
        ancillaryDuties: null
    };
    if (isWorkloadTemplate) {
        const template = parseWorkloadTemplateRows(rows);
        draft.templateLoads = template.teachingLoads;
        draft.ancillaryDuties = template.ancillaryDuties;
    }
    return draft;
};

// --------------------------------------------------------------- review screen

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// "N/A", "n/a", "None", "Not applicable", "wala"... typed where a duty name goes.
const NO_DUTY_TEXT = new Set(['na', 'none', 'notapplicable', 'nil', 'nothing', 'wala', 'walanaman']);
function isNoDutyText(text) {
    const letters = String(text || '').toLowerCase().replace(/[^a-z]/g, '');
    return !letters || NO_DUTY_TEXT.has(letters);
}

function gradeLevelFromSection(section) {
    return section.match(/Grade\s+\d+/i)?.[0] || section;
}

/**
 * Shows the draft for the teacher to check and correct. Resolves with the
 * reviewed class program, or null if the teacher cancels.
 */
// term: the trimester from my_class_program_status() (supabase/school_terms.sql),
// or null when no trimester dates are set. Its school year can't be changed.
window.openClassProgramReview = function (draft, { fileName, quality, currentDuties, defaultSchoolYear, term = null, taughtSubjects = null }) {
    const modal = document.getElementById('classProgramReviewModal');
    const byId = (id) => document.getElementById(id);
    const scheduleBody = byId('reviewScheduleRows');
    const dutiesBody = byId('reviewDutyRows');
    const saveBtn = byId('reviewSaveBtn');
    const saveReason = byId('reviewSaveReason');
    let blocker = null;
    saveBtn.disabled = false;

    byId('reviewFileName').textContent = fileName;

    const problems = quality ? photoProblems(quality) : [];
    const warning = byId('reviewPhotoWarning');
    warning.hidden = !problems.length;
    if (problems.length) {
        byId('reviewPhotoProblems').textContent = problems.join(', ');
    }

    const missing = [];
    const fields = {
        reviewSection: draft.section,
        reviewRoom: draft.room,
        reviewSchoolYear: draft.schoolYear || defaultSchoolYear,
        reviewMale: draft.male ?? '',
        reviewFemale: draft.female ?? ''
    };
    const termYear = term?.term ? term.school_year : '';
    if (termYear) fields.reviewSchoolYear = termYear;
    Object.entries(fields).forEach(([id, value]) => { byId(id).value = value; });
    byId('reviewSchoolYear').readOnly = Boolean(termYear);
    if (!draft.section) missing.push('section');
    if (!draft.room) missing.push('room');
    if (!draft.schoolYear && !termYear) missing.push('school year');
    if (draft.male === null && draft.female === null) missing.push('number of boys and girls');

    const noTimetable = !draft.isWorkloadTemplate && !draft.scheduleMatrix.length;
    const notes = [];
    if (noTimetable) {
        notes.push(quality
            ? 'Couldn\'t find the timetable in this photo. Enter it below or retake the photo.'
            : 'Couldn\'t find a timetable (a row with Time and Monday to Friday). Enter it below or check the file.');
    }
    if (missing.length) notes.push(`Not found in the file: ${missing.join(', ')}. Fill these in if you know them.`);
    byId('reviewNotes').innerHTML = notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('');
    byId('reviewNotes').hidden = !notes.length;

    function addScheduleRow(row = {}) {
        const tr = document.createElement('tr');
        const doubtful = row.doubtful || [];
        const input = (key, type = 'text') => `<td><input type="${type}" data-key="${key}" value="${escapeHtml(row[key] ?? '')}"${doubtful.includes(key) ? ' class="is-doubtful" title="The photo was hard to read here"' : ''}${type === 'number' ? ' min="0"' : ''}></td>`;
        tr.innerHTML = input('time') + input('min', 'number') + DAY_KEYS.map((day) => input(day)).join('')
            + '<td><button type="button" class="review-remove" aria-label="Remove row"><i class="fas fa-times"></i></button></td>';
        scheduleBody.appendChild(tr);
    }

    function addDutyRow(duty = {}) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td><input type="text" data-key="duty_title" value="${escapeHtml(duty.duty_title || '')}"></td>`
            + `<td><input type="number" data-key="hours_per_week" min="0" step="0.5" value="${escapeHtml(duty.hours_per_week ?? '')}"></td>`
            + '<td><button type="button" class="review-remove" aria-label="Remove duty"><i class="fas fa-times"></i></button></td>';
        dutiesBody.appendChild(tr);
    }

    scheduleBody.innerHTML = '';
    draft.scheduleMatrix.forEach(addScheduleRow);
    if (noTimetable) addScheduleRow();

    // The teacher must answer Yes or No, so the duties can't be skipped.
    const prefilledDuties = draft.ancillaryDuties || currentDuties || [];
    const dutyEditor = byId('reviewDutyEditor');
    const dutyStatus = byId('reviewDutyStatus');
    const choiceInputs = [...modal.querySelectorAll('input[name="reviewHasDuties"]')];
    choiceInputs.forEach((input) => { input.checked = false; });
    dutyEditor.hidden = true;
    dutiesBody.innerHTML = '';
    prefilledDuties.forEach(addDutyRow);
    byId('reviewDutySource').textContent = !prefilledDuties.length
        ? 'Add each duty and its hours per week.'
        : draft.ancillaryDuties
            ? 'From the Workload Data sheet. Check them and add any that are missing.'
            : 'Your current ancillary duties. Check them and add any that are missing.';

    function dutyChoice() {
        return choiceInputs.find((input) => input.checked)?.value || null;
    }

    function readSchedule() {
        return [...scheduleBody.rows].map((tr) => {
            const row = {};
            tr.querySelectorAll('input').forEach((input) => { row[input.dataset.key] = input.value.trim(); });
            row.time = normaliseTime(row.time);
            row.min = parseInt(row.min, 10) || parseTimeToMinutes(row.time)?.durationMins || 0;
            return row;
        }).filter((row) => row.time || DAY_KEYS.some((day) => row[day]));
    }

    function dutyRows() {
        return [...dutiesBody.rows].map((tr) => ({
            duty_title: tr.querySelector('[data-key="duty_title"]').value.trim(),
            hours_per_week: parseFloat(tr.querySelector('[data-key="hours_per_week"]').value) || 0
        })).filter((duty) => duty.duty_title || duty.hours_per_week);
    }

    function readDuties() {
        if (dutyChoice() !== 'yes') return [];
        return dutyRows().filter((duty) => !isNoDutyText(duty.duty_title) && duty.hours_per_week > 0);
    }

    // Returns a message when the duty answer can't be saved yet, otherwise null.
    function dutyProblem() {
        const choice = dutyChoice();
        if (!choice) return 'Answer Yes or No to continue.';
        if (choice === 'no') return null;
        const rows = dutyRows();
        if (rows.some((duty) => duty.duty_title && isNoDutyText(duty.duty_title))) {
            return 'If you have no ancillary duties, choose "No, I have none" instead of typing N/A.';
        }
        if (rows.some((duty) => !duty.duty_title || duty.hours_per_week <= 0)) {
            return 'Each duty needs a name and its hours per week.';
        }
        if (!rows.length) return 'Add at least one duty, or choose "No, I have none".';
        return null;
    }

    // Which timetable subjects the teacher teaches themselves. Starts from
    // their name in the file, or their last answer; with neither, every subject
    // is ticked. A name that only might be theirs is left for them to tick.
    const subjectKey = (name) => cellText(name).toLowerCase();
    const previouslyTaught = Array.isArray(taughtSubjects) ? window.taughtSubjectFilter({ taughtSubjects }) : null;
    const taughtChoice = new Map();
    const match = draft.teacherMatch;
    if (match && ['own', 'found', 'maybe'].includes(match.status)) {
        match.subjects.forEach(({ subject, mine }, key) => {
            taughtChoice.set(key, mine === null ? Boolean(previouslyTaught?.(subject)) : mine === true);
        });
    }
    const teacherNote = byId('reviewTeacherNote');
    teacherNote.hidden = !match;
    teacherNote.textContent = match ? window.classProgramTeacherNote(match) : '';
    teacherNote.classList.toggle('is-unsure', Boolean(match) && !['own', 'found'].includes(match.status));
    const teachesSubject = (name) => {
        const key = subjectKey(name);
        if (!taughtChoice.has(key)) taughtChoice.set(key, previouslyTaught ? previouslyTaught(name) : true);
        return taughtChoice.get(key);
    };

    // Every subject in the timetable, and the teacher's ticked ones.
    function timetableLoads() {
        const schedule = readSchedule();
        const gradeLevel = gradeLevelFromSection(byId('reviewSection').value.trim());
        if (schedule.length || !draft.templateLoads) return { all: window.deriveTeachingLoads(schedule, gradeLevel), fromTimetable: true };
        return { all: draft.templateLoads, fromTimetable: false };
    }

    function currentLoads() {
        const { all, fromTimetable } = timetableLoads();
        return fromTimetable ? all.filter((load) => teachesSubject(load.subject_category)) : all;
    }

    // null when every subject is ticked, so new subjects in a later upload count too.
    function taughtSubjectList() {
        const { all, fromTimetable } = timetableLoads();
        if (!fromTimetable) return null;
        const ticked = all.filter((load) => teachesSubject(load.subject_category)).map((load) => load.subject_category);
        return ticked.length === all.length ? null : ticked;
    }

    function renderLoads() {
        const { all, fromTimetable } = timetableLoads();
        const list = byId('reviewLoads');
        const focusedKey = list.contains(document.activeElement) ? document.activeElement.dataset.subject : null;
        list.innerHTML = all.length
            ? all.map((load) => {
                const hours = `${(load.minutes_per_week / 60).toFixed(1)} hrs/week`;
                if (!fromTimetable) return `<li><span>${escapeHtml(load.subject_category)}</span><strong>${hours}</strong></li>`;
                const taught = teachesSubject(load.subject_category);
                const named = match?.subjects.get(subjectKey(load.subject_category));
                const teacherTag = named?.teacher && !load.subject_category.includes(named.teacher)
                    ? ` <small>${escapeHtml(named.teacher)}</small>` : '';
                const askTag = named?.mine === 'maybe' ? ' <small class="review-ask">Is this you?</small>' : '';
                return `<li class="${taught ? '' : 'is-not-taught'}"><label><input type="checkbox" data-subject="${escapeHtml(subjectKey(load.subject_category))}"${taught ? ' checked' : ''}> <span class="review-load-name">${escapeHtml(load.subject_category)}</span>${teacherTag}${askTag}</label>`
                    + `<strong>${taught ? hours : 'Not counted'}</strong></li>`;
            }).join('')
            : '<li class="review-empty">No teaching subjects yet.</li>';
        if (focusedKey) list.querySelector(`[data-subject="${CSS.escape(focusedKey)}"]`)?.focus();
        return { all, fromTimetable };
    }

    function refresh() {
        const { all, fromTimetable } = renderLoads();
        const loads = currentLoads();
        const totalMinutes = loads.reduce((sum, load) => sum + load.minutes_per_week, 0);
        byId('reviewLoadsTotal').textContent = loads.length ? `${(totalMinutes / 60).toFixed(1)} hrs/week` : '';

        const schoolYear = normaliseSchoolYear(byId('reviewSchoolYear').value);
        byId('reviewSchoolYearHint').textContent = termYear
            ? (term.first_uploaded_at
                ? `This replaces your Trimester ${term.term} class program for SY ${termYear}. The current one is kept under Previous uploads.`
                : `This is your Trimester ${term.term} class program for SY ${termYear}. You can change it for 7 days after saving; then it is locked until the next trimester.`)
            : schoolYear
                ? `Saving replaces your class program for SY ${schoolYear}. The current one is kept under Previous uploads.`
                : 'Enter the school year as YYYY-YYYY, e.g. 2026-2027.';
        const choice = dutyChoice();
        dutyEditor.hidden = choice !== 'yes';
        const problem = dutyProblem();
        const duties = readDuties();
        let status = problem || '';
        if (!problem && choice === 'no') {
            status = prefilledDuties.length
                ? `No ancillary duties will be saved for this school year. Your current ${prefilledDuties.length === 1 ? 'duty' : 'duties'} (${prefilledDuties.map((duty) => duty.duty_title).join(', ')}) will be removed.`
                : 'No ancillary duties will be saved for this school year.';
        } else if (!problem) {
            const hours = duties.reduce((sum, duty) => sum + duty.hours_per_week, 0);
            status = `${duties.length} ${duties.length === 1 ? 'duty' : 'duties'}, ${hours.toFixed(1)} hrs/week.`;
        }
        dutyStatus.textContent = status;
        dutyStatus.classList.toggle('is-problem', Boolean(problem));

        // The upload button stays clickable; while something is missing it says
        // what, beside the button, and clicking it jumps to that spot.
        if (!schoolYear) {
            blocker = { message: 'Enter the school year (e.g. 2026-2027).', target: byId('reviewSchoolYear') };
        } else if (problem) {
            blocker = { message: problem, target: dutyChoice() === 'yes' ? dutyEditor : modal.querySelector('.review-duty-choice') };
        } else if (fromTimetable && all.length && !loads.length) {
            blocker = { message: 'Tick the subjects you teach yourself.', target: byId('reviewLoads') };
        } else if (!loads.length && !duties.length) {
            blocker = { message: 'Add your timetable before uploading.', target: scheduleBody };
        } else {
            blocker = null;
        }
        saveReason.textContent = blocker ? blocker.message : '';
        saveBtn.classList.toggle('is-blocked', Boolean(blocker));
        saveBtn.setAttribute('aria-disabled', blocker ? 'true' : 'false');
    }

    function showBlocker() {
        const target = blocker.target;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('review-attention');
        setTimeout(() => target.classList.remove('review-attention'), 1600);
        const focusable = target.matches('input') ? target : target.querySelector('input');
        focusable?.focus({ preventScroll: true });
    }

    function onChoiceChange() {
        if (dutyChoice() === 'yes' && !dutiesBody.rows.length) addDutyRow();
        refresh();
    }

    function onTableClick(e) {
        const removeBtn = e.target.closest('.review-remove');
        if (removeBtn) {
            removeBtn.closest('tr').remove();
            refresh();
        }
    }

    function onInput(e) {
        if (e.target.dataset.subject !== undefined) {
            taughtChoice.set(e.target.dataset.subject, e.target.checked);
        }
        if (e.target.classList.contains('is-doubtful')) {
            e.target.classList.remove('is-doubtful');
            e.target.removeAttribute('title');
        }
        refresh();
    }

    return new Promise((resolve) => {
        const addRowBtn = byId('reviewAddRowBtn');
        const addDutyBtn = byId('reviewAddDutyBtn');
        const closers = [byId('reviewCancelBtn'), byId('reviewCloseBtn')];
        const onAddRow = () => { addScheduleRow(); refresh(); };
        const onAddDuty = () => { addDutyRow(); refresh(); };

        function finish(result) {
            modal.removeEventListener('input', onInput);
            modal.removeEventListener('click', onTableClick);
            addRowBtn.removeEventListener('click', onAddRow);
            addDutyBtn.removeEventListener('click', onAddDuty);
            saveBtn.removeEventListener('click', onSave);
            choiceInputs.forEach((input) => input.removeEventListener('change', onChoiceChange));
            closers.forEach((btn) => btn.removeEventListener('click', onCancel));
            modal.classList.remove('active');
            document.body.style.overflow = '';
            resolve(result);
        }

        function onCancel() { finish(null); }

        function onSave() {
            refresh();
            if (blocker) {
                showBlocker();
                return;
            }
            const schedule = readSchedule();
            const section = byId('reviewSection').value.trim();
            const male = parseInt(byId('reviewMale').value, 10);
            const female = parseInt(byId('reviewFemale').value, 10);
            const loads = currentLoads();
            const duties = readDuties();
            const teachingMinutes = loads.reduce((sum, load) => sum + load.minutes_per_week, 0);
            const ancillaryHours = duties.reduce((sum, duty) => sum + duty.hours_per_week, 0);
            const round = (value) => Math.round(value * 10) / 10;

            finish({
                schoolYear: normaliseSchoolYear(byId('reviewSchoolYear').value),
                teachingLoads: loads,
                ancillaryDuties: duties,
                classProgram: {
                    section,
                    room: byId('reviewRoom').value.trim(),
                    schoolYear: normaliseSchoolYear(byId('reviewSchoolYear').value),
                    male: Number.isFinite(male) ? male : null,
                    female: Number.isFinite(female) ? female : null,
                    principalName: draft.principalName || '',
                    coreHours: round(teachingMinutes / 60),
                    ancillaryHours: round(ancillaryHours),
                    totalLogged: round(teachingMinutes / 60 + ancillaryHours),
                    // The teacher's explicit answer, so "none" isn't mistaken for "skipped".
                    ancillaryAnswer: { hasDuties: dutyChoice() === 'yes', answeredAt: new Date().toISOString() },
                    scheduleMatrix: schedule,
                    taughtSubjects: taughtSubjectList()
                },
                keepCurrentProgram: draft.isWorkloadTemplate && !schedule.length
            });
        }

        modal.addEventListener('input', onInput);
        modal.addEventListener('click', onTableClick);
        addRowBtn.addEventListener('click', onAddRow);
        addDutyBtn.addEventListener('click', onAddDuty);
        saveBtn.addEventListener('click', onSave);
        choiceInputs.forEach((input) => input.addEventListener('change', onChoiceChange));
        closers.forEach((btn) => btn.addEventListener('click', onCancel));

        refresh();
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
    });
};
