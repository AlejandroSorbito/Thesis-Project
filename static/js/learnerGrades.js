// Learner Assessment & Grades Storage on the teacher dashboard.
//
// The teacher uploads a class list (.xlsx, .xls, .ods or .csv) with one row per
// learner and one column per learning area. The General Average follows
// DepEd Order No. 8, s. 2015: every learning area has equal weight, the
// average is the sum of the grades divided by the number of learning areas,
// and it is reported as a whole number with its descriptor. MAPEH, when only
// its components (Music, Arts, PE, Health) are given, is their average.
//
// Saved grades go to learner_grades (supabase/learner_grades.sql), readable
// only by the teacher who saved them.

(function () {
    // Canonical learning area -> header spellings (lower case, without punctuation).
    const AREA_ALIASES = {
        'Filipino': ['filipino', 'fil'],
        'English': ['english', 'eng'],
        'Mathematics': ['mathematics', 'math', 'maths'],
        'Science': ['science', 'sci'],
        'Araling Panlipunan': ['araling panlipunan', 'ap', 'araling panlipunan ap'],
        'MAPEH': ['mapeh'],
        'GMRC': ['gmrc', 'gmrc values education', 'values education', 'esp', 'edukasyon sa pagpapakatao', 'gmrc values'],
        'EPP': ['epp', 'edukasyong pantahanan at pangkabuhayan', 'epp edukasyong pantahanan at pangkabuhayan', 'tle', 'epptle', 'epp tle'],
        'Makabansa': ['makabansa'],
        'Language': ['language'],
        'Reading and Literacy': ['reading and literacy', 'reading literacy', 'reading'],
        'Mother Tongue': ['mother tongue', 'mtb', 'mtbmle', 'mtb mle']
    };
    const MAPEH_PARTS = {
        Music: ['music'],
        Arts: ['arts', 'art'],
        'Physical Education': ['physical education', 'pe'],
        Health: ['health']
    };
    const AREA_ORDER = ['Language', 'Reading and Literacy', 'Mother Tongue', 'Filipino', 'English', 'Mathematics', 'Science',
        'Araling Panlipunan', 'Makabansa', 'EPP', 'MAPEH', 'GMRC'];
    const IGNORE_HEADERS = ['no', '#', 'number', 'average', 'general average', 'gen ave', 'gen average', 'ga', 'final average',
        'remarks', 'status', 'deped status', 'descriptor', 'rank', 'section', 'grade', 'grade level', 'birthdate', 'age'];
    const PERIOD_LABEL = { Q1: 'Quarter 1', Q2: 'Quarter 2', Q3: 'Quarter 3', Q4: 'Quarter 4' };

    const clean = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();
    const findKey = (dictionary, header) => Object.keys(dictionary).find((key) => dictionary[key].includes(clean(header)));

    // DepEd descriptors for a rounded grade.
    function descriptor(grade) {
        if (grade === null || grade === undefined) return { label: 'Incomplete', css: 'grade-desc--none' };
        if (grade >= 90) return { label: 'Outstanding', css: 'grade-desc--outstanding' };
        if (grade >= 85) return { label: 'Very Satisfactory', css: 'grade-desc--vs' };
        if (grade >= 80) return { label: 'Satisfactory', css: 'grade-desc--s' };
        if (grade >= 75) return { label: 'Fairly Satisfactory', css: 'grade-desc--fs' };
        return { label: 'Did Not Meet Expectations', css: 'grade-desc--dnme' };
    }

    function readGrade(value) {
        if (value === null || value === undefined || String(value).trim() === '') return { empty: true };
        const number = Number(String(value).replace(',', '.').trim());
        if (!Number.isFinite(number) || number < 0 || number > 100) return { invalid: true };
        return { value: number };
    }

    /**
     * Reads a class list from spreadsheet rows (arrays of cells).
     * Returns { subjects, learners, warnings } or { error }.
     */
    function parseGradeRows(rows) {
        const isHeader = (row) => Array.isArray(row) && row.some((cell) => ['lrn', 'learner name', 'learner s name', 'name of learner', 'learners name', 'name', 'learner full name', 'full name', 'student name', 'last name', 'surname'].includes(clean(cell)));
        const headerIndex = rows.findIndex(isHeader);
        if (headerIndex === -1) {
            return { error: 'Could not find the header row. The file needs a row with an "LRN" or "Learner Name" column, followed by one column per learning area. Download the template to see the layout.' };
        }
        const headers = rows[headerIndex].map((cell) => String(cell ?? '').trim());

        let lrnCol = -1, nameCol = -1, lastCol = -1, firstCol = -1, middleCol = -1, sexCol = -1;
        const areaCols = [];   // { col, area }
        const partCols = [];   // { col, part }
        const otherCols = [];  // unknown headers that may be learning areas
        headers.forEach((header, col) => {
            const key = clean(header);
            if (!key) return;
            if (['lrn', 'learner reference number', 'lrn no', 'student id'].includes(key)) lrnCol = col;
            else if (['learner name', 'learner s name', 'name of learner', 'learners name', 'name', 'learner full name', 'full name', 'student name'].includes(key)) nameCol = col;
            else if (['last name', 'surname', 'family name'].includes(key)) lastCol = col;
            else if (['first name', 'given name'].includes(key)) firstCol = col;
            else if (['middle name', 'middle initial', 'mi'].includes(key)) middleCol = col;
            else if (['sex', 'gender', 'm f'].includes(key)) sexCol = col;
            else if (IGNORE_HEADERS.includes(key)) return;
            else if (findKey(AREA_ALIASES, header)) areaCols.push({ col, area: findKey(AREA_ALIASES, header) });
            else if (findKey(MAPEH_PARTS, header)) partCols.push({ col, part: findKey(MAPEH_PARTS, header) });
            else otherCols.push({ col, area: header });
        });
        if (nameCol === -1 && lastCol === -1 && firstCol === -1) {
            return { error: 'The header row has no learner name column. Name it "Learner Name", or use "Last Name" and "First Name" columns.' };
        }

        const dataRows = rows.slice(headerIndex + 1).filter((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== ''));
        // Unknown columns count as learning areas only if they hold grades.
        otherCols.forEach(({ col, area }) => {
            const values = dataRows.map((row) => readGrade(row[col])).filter((g) => !g.empty);
            if (values.length && values.every((g) => !g.invalid)) areaCols.push({ col, area });
        });
        const useMapehParts = partCols.length > 0 && !areaCols.some((c) => c.area === 'MAPEH');
        if (!areaCols.length && !useMapehParts) {
            return { error: 'No learning area columns were found (e.g. Filipino, English, Mathematics). Download the template to see the layout.' };
        }

        const subjects = [...new Set([...areaCols.map((c) => c.area), ...(useMapehParts ? ['MAPEH'] : [])])]
            .sort((a, b) => {
                const ia = AREA_ORDER.indexOf(a), ib = AREA_ORDER.indexOf(b);
                return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
            });

        const warnings = [];
        const learners = [];
        dataRows.forEach((row, index) => {
            const cell = (col) => (col === -1 ? '' : String(row[col] ?? '').trim());
            let name = cell(nameCol);
            if (!name) {
                const last = cell(lastCol), first = cell(firstCol), middle = cell(middleCol);
                name = last && first ? `${last}, ${first}${middle ? ` ${middle}` : ''}` : (last || first);
            }
            const lrn = cell(lrnCol).replace(/\.0+$/, '');
            const lowered = name.toLowerCase();
            // Group headings and summary rows in DepEd class lists.
            if (!name || /^(male|female|boys|girls|total|class average|average|highest|lowest)\b/.test(lowered) || /<=+ ?total/.test(lowered)) return;

            const grades = {};
            const invalid = [];
            areaCols.forEach(({ col, area }) => {
                const grade = readGrade(row[col]);
                if (grade.invalid) invalid.push(area);
                else if (!grade.empty) grades[area] = grade.value;
            });
            if (useMapehParts) {
                const parts = partCols.map(({ col }) => readGrade(row[col])).filter((g) => !g.empty && !g.invalid).map((g) => g.value);
                if (parts.length) grades.MAPEH = Math.round(parts.reduce((a, b) => a + b, 0) / parts.length);
            }
            if (invalid.length) warnings.push(`Row ${headerIndex + index + 2} (${name}): ${invalid.join(', ')} is not a grade from 0 to 100, so it was left blank.`);

            const values = subjects.map((s) => grades[s]).filter((g) => g !== undefined);
            const missing = subjects.filter((s) => grades[s] === undefined);
            const exact = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
            const sexText = cell(sexCol).toUpperCase();
            learners.push({
                lrn: lrn || null,
                name,
                sex: sexText.startsWith('M') ? 'M' : sexText.startsWith('F') ? 'F' : null,
                grades,
                missing,
                average: exact === null ? null : Math.round(exact * 100) / 100,
                complete: missing.length === 0 && values.length > 0
            });
        });

        if (!learners.length) return { error: 'No learners were found under the header row.' };
        const lrnSeen = new Map();
        learners.forEach((l) => {
            if (!l.lrn) return;
            if (lrnSeen.has(l.lrn)) warnings.push(`LRN ${l.lrn} appears more than once (${lrnSeen.get(l.lrn)} and ${l.name}).`);
            else lrnSeen.set(l.lrn, l.name);
            if (!/^\d{12}$/.test(l.lrn)) warnings.push(`${l.name}: LRN "${l.lrn}" is not 12 digits.`);
        });
        const incomplete = learners.filter((l) => !l.complete).length;
        if (incomplete) warnings.push(`${incomplete} learner${incomplete === 1 ? ' has' : 's have'} a missing grade, so the General Average is marked incomplete.`);
        if (useMapehParts) warnings.push('MAPEH was worked out as the average of its components (Music, Arts, PE, Health).');
        return { subjects, learners, warnings };
    }

    // Rounded General Average (DO 8, s. 2015 reports it as a whole number).
    const roundedAverage = (learner) => (learner.average === null ? null : Math.round(learner.average));

    window.LearnerGrades = { parseGradeRows, descriptor, roundedAverage };

    // ------------------------------------------------------------------ UI

    const state = {
        teacherId: null,
        schoolYear: null,
        period: 'Q1',
        subjects: [],
        learners: [],
        fileName: null,
        unsaved: false,
        savedAt: null
    };

    const byId = (id) => document.getElementById(id);
    const db = () => window.supabaseClient;
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

    function problemText(error) {
        const message = error?.message || '';
        if (/learner_grades|relation .* does not exist|schema cache/i.test(message)) {
            return 'Saving grades is not set up yet. Ask your administrator to run supabase/learner_grades.sql.';
        }
        return message || 'Something went wrong. Please try again.';
    }

    function setStatus(text, kind = 'info') {
        const status = byId('gradesStatus');
        if (!status) return;
        status.textContent = text;
        status.className = `grades-status grades-status--${kind}`;
    }

    function setWarnings(list) {
        const box = byId('gradesWarnings');
        if (!box) return;
        box.replaceChildren();
        box.hidden = !list.length;
        list.slice(0, 8).forEach((text) => {
            const item = document.createElement('li');
            item.textContent = text;
            box.appendChild(item);
        });
        if (list.length > 8) {
            const more = document.createElement('li');
            more.textContent = `…and ${list.length - 8} more.`;
            box.appendChild(more);
        }
    }

    function renderSummary() {
        const summary = byId('gradesSummary');
        if (!summary) return;
        summary.replaceChildren();
        if (!state.learners.length) { summary.hidden = true; return; }
        summary.hidden = false;
        const averages = state.learners.map(roundedAverage).filter((g) => g !== null);
        const classAverage = averages.length ? averages.reduce((a, b) => a + b, 0) / averages.length : null;
        const counts = {};
        state.learners.forEach((l) => {
            const label = descriptor(l.complete ? roundedAverage(l) : null).label;
            counts[label] = (counts[label] || 0) + 1;
        });
        const below = state.learners.filter((l) => Object.values(l.grades).some((g) => g < 75)).length;
        const chip = (label, value, css = '') => {
            const span = document.createElement('span');
            span.className = `grades-chip ${css}`;
            const strong = document.createElement('strong');
            strong.textContent = value;
            span.append(strong, document.createTextNode(` ${label}`));
            summary.appendChild(span);
        };
        chip('learners', String(state.learners.length));
        if (classAverage !== null) chip('class average', classAverage.toFixed(2));
        ['Outstanding', 'Very Satisfactory', 'Satisfactory', 'Fairly Satisfactory', 'Did Not Meet Expectations', 'Incomplete'].forEach((label) => {
            if (counts[label]) chip(label, String(counts[label]), descriptor(label === 'Incomplete' ? null : { Outstanding: 90, 'Very Satisfactory': 85, Satisfactory: 80, 'Fairly Satisfactory': 75, 'Did Not Meet Expectations': 0 }[label]).css);
        });
        if (below) chip(`with a grade below 75 in at least one learning area`, String(below), 'grade-desc--dnme');
    }

    function renderTable() {
        const head = byId('studentGradesTableHead');
        const body = byId('studentGradesTableBody');
        if (!head || !body) return;
        const columns = ['#', 'LRN', 'Learner', ...state.subjects, 'General Average', 'Descriptor'];
        const headRow = document.createElement('tr');
        columns.forEach((text) => {
            const th = document.createElement('th');
            th.textContent = text;
            headRow.appendChild(th);
        });
        head.replaceChildren(headRow);

        body.replaceChildren();
        if (!state.learners.length) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = columns.length;
            cell.className = 'grades-empty';
            cell.textContent = `No grades saved for ${PERIOD_LABEL[state.period]}, school year ${state.schoolYear || ''}. Upload your class list to start.`;
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }
        state.learners.forEach((learner, index) => {
            const row = document.createElement('tr');
            const add = (text, className) => {
                const td = document.createElement('td');
                td.textContent = text;
                if (className) td.className = className;
                row.appendChild(td);
                return td;
            };
            add(String(index + 1), 'grades-num');
            add(learner.lrn || '—', 'grades-lrn');
            const name = add(learner.name, 'grades-name');
            if (learner.sex) name.title = learner.sex === 'M' ? 'Male' : 'Female';
            state.subjects.forEach((subject) => {
                const grade = learner.grades[subject];
                const td = add(grade === undefined ? '—' : String(grade), 'grades-cell');
                if (grade !== undefined && grade < 75) td.classList.add('grades-cell--low');
                if (grade === undefined) td.classList.add('grades-cell--missing');
            });
            const rounded = roundedAverage(learner);
            const avg = add(rounded === null ? '—' : String(rounded), 'grades-average');
            if (learner.average !== null) avg.title = `Exact average: ${learner.average.toFixed(2)}${learner.complete ? '' : ` (missing: ${learner.missing.join(', ')})`}`;
            const desc = descriptor(learner.complete ? rounded : null);
            const td = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `grade-desc ${desc.css}`;
            badge.textContent = desc.label;
            td.appendChild(badge);
            row.appendChild(td);
            body.appendChild(row);
        });
    }

    function render() {
        renderTable();
        renderSummary();
        const save = byId('saveGradesBtn');
        if (save) {
            save.disabled = !state.unsaved;
            save.title = state.unsaved ? '' : 'Upload a class list first; saved grades are already stored.';
        }
        const clear = byId('clearGradesBtn');
        if (clear) clear.hidden = !state.learners.length || state.unsaved;
    }

    async function loadSaved() {
        if (!state.teacherId) return;
        setStatus(`Loading saved grades for ${PERIOD_LABEL[state.period]}...`);
        const { data, error } = await db()
            .from('learner_grades')
            .select('*')
            .eq('teacher_id', state.teacherId)
            .eq('school_year', state.schoolYear)
            .eq('grading_period', state.period)
            .order('row_order', { ascending: true });
        state.unsaved = false;
        state.fileName = null;
        setWarnings([]);
        if (error) {
            console.error('Could not load grades:', error.message);
            state.subjects = [];
            state.learners = [];
            render();
            setStatus(problemText(error), 'error');
            return;
        }
        const rows = data || [];
        const subjects = [];
        rows.forEach((r) => Object.keys(r.grades || {}).forEach((s) => { if (!subjects.includes(s)) subjects.push(s); }));
        state.subjects = subjects.sort((a, b) => {
            const ia = AREA_ORDER.indexOf(a), ib = AREA_ORDER.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        state.learners = rows.map((r) => {
            const missing = state.subjects.filter((s) => r.grades?.[s] === undefined);
            return {
                lrn: r.lrn, name: r.learner_name, sex: r.sex, grades: r.grades || {},
                average: r.general_average === null ? null : Number(r.general_average),
                missing, complete: missing.length === 0 && Object.keys(r.grades || {}).length > 0
            };
        });
        state.savedAt = rows[0]?.saved_at || null;
        render();
        setStatus(rows.length
            ? `Showing saved grades: ${PERIOD_LABEL[state.period]}, SY ${state.schoolYear} · ${plural(rows.length, 'learner')} · saved ${new Date(state.savedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}${rows[0]?.source_file ? ` from ${rows[0].source_file}` : ''}.`
            : `Nothing saved yet for ${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}.`);
    }

    async function readFile(file) {
        if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader did not load. Please refresh the page.');
        const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        // Use the first sheet that has a header row.
        for (const sheetName of workbook.SheetNames) {
            const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '', raw: true });
            const parsed = parseGradeRows(rows);
            if (!parsed.error) return parsed;
            if (sheetName === workbook.SheetNames[workbook.SheetNames.length - 1]) return parsed;
        }
        return { error: 'The file has no sheets.' };
    }

    async function onFileChosen(file) {
        if (!file) return;
        if (!/\.(xlsx|xls|xlsm|ods|csv)$/i.test(file.name)) {
            alert('Please upload a spreadsheet (.xlsx, .xls, .ods or .csv).');
            return;
        }
        if (state.unsaved && !window.confirm('You have uploaded grades that are not saved yet. Replace them with this file?')) return;
        let parsed;
        try {
            parsed = await readFile(file);
        } catch (err) {
            console.error('Could not read the grades file:', err);
            alert(`The file could not be read. ${err.message || ''}`.trim());
            return;
        }
        if (parsed.error) {
            alert(parsed.error);
            return;
        }
        state.subjects = parsed.subjects;
        state.learners = parsed.learners;
        state.fileName = file.name;
        state.unsaved = true;
        render();
        setWarnings(parsed.warnings);
        setStatus(`Read ${plural(parsed.learners.length, 'learner')} and ${plural(parsed.subjects.length, 'learning area')} from ${file.name}. Not saved yet: check the grades, then press Save Records to store them as ${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}.`, 'pending');
    }

    async function save(button) {
        if (!state.unsaved || !state.learners.length) return;
        const { data: existing, error: countError } = await db()
            .from('learner_grades')
            .select('id')
            .eq('teacher_id', state.teacherId)
            .eq('school_year', state.schoolYear)
            .eq('grading_period', state.period);
        if (countError) {
            alert(`The grades could not be saved. ${problemText(countError)}`);
            return;
        }
        if (existing?.length && !window.confirm(`${PERIOD_LABEL[state.period]} already has ${plural(existing.length, 'saved learner')}. Replace them with the ${plural(state.learners.length, 'learner')} you uploaded?`)) return;

        const section = byId('gradesAdvisoryMeta')?.dataset.section || null;
        const rows = state.learners.map((l, index) => ({
            teacher_id: state.teacherId,
            school_year: state.schoolYear,
            grading_period: state.period,
            section,
            row_order: index,
            lrn: l.lrn,
            learner_name: l.name.slice(0, 120),
            sex: l.sex,
            grades: l.grades,
            general_average: l.average,
            source_file: state.fileName
        }));

        button.disabled = true;
        const label = button.innerHTML;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
        try {
            const scope = { teacher_id: state.teacherId, school_year: state.schoolYear, grading_period: state.period };
            const { data: previous } = existing?.length
                ? await db().from('learner_grades').select('*').match(scope)
                : { data: [] };
            const { error: deleteError } = await db().from('learner_grades').delete().match(scope);
            if (deleteError) throw deleteError;
            const { error: insertError } = await db().from('learner_grades').insert(rows);
            if (insertError) {
                // Put the earlier grades back so nothing is lost.
                if (previous?.length) {
                    await db().from('learner_grades').insert(previous.map(({ id, ...rest }) => rest));
                }
                throw insertError;
            }
            window.logActivity?.('grades.save', `${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}: ${plural(rows.length, 'learner')}`);
            await loadSaved();
            setStatus(`Saved ${plural(rows.length, 'learner')} for ${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}. Only you can see these grades.`, 'ok');
        } catch (err) {
            console.error('Could not save grades:', err);
            alert(`The grades could not be saved. ${problemText(err)}`);
        } finally {
            button.innerHTML = label;
            button.disabled = !state.unsaved;
        }
    }

    async function clearSaved(button) {
        if (!window.confirm(`Delete the saved grades for ${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}? This cannot be undone.`)) return;
        button.disabled = true;
        const { error } = await db().from('learner_grades').delete()
            .match({ teacher_id: state.teacherId, school_year: state.schoolYear, grading_period: state.period });
        button.disabled = false;
        if (error) {
            alert(`The grades could not be deleted. ${problemText(error)}`);
            return;
        }
        window.logActivity?.('grades.delete', `${PERIOD_LABEL[state.period]}, SY ${state.schoolYear}`);
        await loadSaved();
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const section = byId('student-grades-section');
        if (!section || !window.supabaseClient) return;

        const quarter = byId('gradeQuarterFilter');
        const fileInput = byId('gradeFileInput');
        state.period = quarter?.value || 'Q1';
        state.schoolYear = window.currentSchoolYear();
        const yearLabel = byId('gradesSchoolYear');
        if (yearLabel) yearLabel.textContent = state.schoolYear;

        byId('uploadGradesBtn')?.addEventListener('click', () => {
            fileInput.value = '';
            fileInput.click();
        });
        fileInput?.addEventListener('change', () => onFileChosen(fileInput.files?.[0]));
        const saveButton = byId('saveGradesBtn');
        saveButton?.addEventListener('click', () => save(saveButton));
        const clearButton = byId('clearGradesBtn');
        clearButton?.addEventListener('click', () => clearSaved(clearButton));
        quarter?.addEventListener('change', async () => {
            if (state.unsaved && !window.confirm('Your uploaded grades are not saved yet. Switch quarters and discard them?')) {
                quarter.value = state.period;
                return;
            }
            state.period = quarter.value;
            await loadSaved();
        });

        const { data: { session } } = await db().auth.getSession();
        if (!session) return;
        state.teacherId = session.user.id;
        await loadSaved();
    });
})();
