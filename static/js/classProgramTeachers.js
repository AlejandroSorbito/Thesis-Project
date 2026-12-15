// Finds which subjects in an uploaded class program belong to the teacher who
// uploaded it, by looking for their name. Loaded before classProgramImport.js.
//
// The name can be in the subject's cell ("Math (Santos)"), in the row below it,
// in a Teacher column, or in a separate list of subjects and teachers. A
// program with the teacher's own name at the top is all theirs.
//
// Section names look just like surnames ("Math - Rizal"), so names without a
// title (Mr., Ms.) only count once the teacher's own name turns up among them.

(function () {
    const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
    const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
    const subjectKey = (value) => tidy(value).toLowerCase();

    // ------------------------------------------------------------- subjects

    // Spellings of the same learning area, so a list that says "Mathematics"
    // matches a timetable that says "Math". A space also matches a hyphen.
    const LEARNING_AREAS = {
        math: ['mathematics', 'math', 'maths', 'matematika'],
        science: ['science & health', 'science', 'agham'],
        english: ['english', 'eng'],
        filipino: ['filipino', 'fil'],
        ap: ['araling panlipunan', 'aral pan', 'aralpan', 'ap'],
        mapeh: ['mapeh'],
        'music & arts': ['music & arts'],
        'pe & health': ['physical education & health', 'pe & health'],
        music: ['music', 'musika'],
        arts: ['arts', 'art', 'sining'],
        pe: ['physical education', 'pe'],
        health: ['health'],
        epp: ['edukasyong pantahanan & pangkabuhayan', 'technology & livelihood education', 'epp/tle', 'epp', 'tle'],
        esp: ['edukasyon sa pagpapakatao', 'good manners & right conduct', 'gmrc & values education', 'gmrc & ve', 'values education', 'gmrc', 'esp'],
        mtb: ['mother tongue', 'mtb mle', 'mtb'],
        makabansa: ['makabansa'],
        language: ['language'],
        'reading & literacy': ['reading & literacy'],
        reading: ['reading'],
        homeroom: ['homeroom guidance program', 'homeroom guidance', 'homeroom', 'hgp'],
        computer: ['computer', 'ict'],
        arabic: ['arabic language', 'arabic'],
        islamic: ['islamic values education', 'islamic values'],
        research: ['research']
    };
    const AREA_PATTERNS = Object.entries(LEARNING_AREAS)
        .flatMap(([area, names]) => names.map((name) => ({ area, name })))
        .sort((a, b) => b.name.length - a.name.length)
        .map(({ area, name }) => {
            // Short all-letter names may be written with dots: "A.P.", "P.E."
            const pattern = /^[a-z]{2,4}$/.test(name) && !['math', 'arts', 'art', 'eng', 'fil'].includes(name)
                ? name.split('').join('\\.?\\s?') + '\\.?'
                : name.replace(/ /g, '[\\s\\-]*').replace(/&/g, '(?:&|\\/|and|at)');
            return { area, pattern: new RegExp(`^${pattern}(?![a-z])`, 'i') };
        });

    function leadingArea(text) {
        for (const { area, pattern } of AREA_PATTERNS) {
            const match = text.match(pattern);
            if (match) return { area, length: match[0].length };
        }
        return null;
    }

    // "Math", "Mathematics" and "Math 5" all give "math".
    const GRADE_PART = /^[\s\-–—]*(?:(?:grade|gr)\.?\s*)?\d+(?:\s*[-–]\s*[a-z](?![a-z]))?/i;
    function areaOf(text) {
        const found = leadingArea(tidy(text));
        if (!found) return '';
        return tidy(text).slice(found.length).replace(GRADE_PART, '').trim() ? '' : found.area;
    }
    const sameSubjectKey = (text) => areaOf(text) || subjectKey(text);

    // ---------------------------------------------------------------- names

    const TITLE_WORDS = ['mr', 'mrs', 'ms', 'miss', 'sir', 'maam', 'mam', 'dr', 'dra', 'engr', 'prof', 'teacher', 'tchr', 'gng', 'bb', 'ginoo', 'ginang', 'binibini'];
    const TITLES = new Set(TITLE_WORDS);
    const TITLE_PATTERN = /(?:^|[\s(\-–—/:,])((?:mr|mrs|ms|miss|sir|ma['’]?am|mam|dra?|engr|prof|teacher|tchr|gng|bb|ginoo|ginang|binibini)(?:\.\s*|\s+)\S.*)$/i;
    const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'lpt', 'maed', 'phd', 'edd']);
    const PARTICLES = new Set(['de', 'del', 'dela', 'delos', 'delas', 'la', 'los', 'las', 'san', 'santa', 'santo']);
    const NOT_NAMES = new Set(('music arts art pe physical education health reading writing remedial remediation enrichment intervention '
        + 'lab laboratory room rm group grade section class quarter week day am pm only language computer ict he agri agriculture industrial '
        + 'home economics livelihood theory practical lecture values guidance homeroom hgp program catch up drill numeracy literacy sped '
        + 'advisory adviser teacher teachers test review tutorial assessment vacant shift lesson subject subjects mother tongue filipino english '
        + 'math mathematics science mapeh epp tle esp gmrc mtb makabansa monday tuesday wednesday thursday friday mon tue wed thu fri time '
        + 'minutes min total load prepared approved noted checked by principal head school district division region year recess lunch break '
        + 'flag ceremony all none various tba na first second third fourth and or of the with for session period activity club co curricular i v vi x').split(' '));

    const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’`]/g, '');

    // "Mrs. Ma. L. de la Cruz Jr." -> ['ma', 'l', 'delacruz']
    function nameWords(text) {
        const words = plain(text).split(/[^a-z]+/).filter(Boolean)
            .map((word) => ({ sta: 'santa', sto: 'santo' }[word] || word));
        while (words.length > 1 && TITLES.has(words[0])) words.shift();
        const kept = words.filter((word, i) => i === 0 || !SUFFIXES.has(word));
        const joined = [];
        let prefix = '';
        kept.forEach((word, i) => {
            if (PARTICLES.has(word) && i < kept.length - 1) {
                prefix += word;
            } else {
                joined.push(prefix + word);
                prefix = '';
            }
        });
        return joined;
    }

    const isTitled = (text) => TITLE_PATTERN.test(` ${tidy(text)}`) && /^\W*\w+/.test(text)
        && TITLES.has(plain(text).split(/[^a-z]+/).filter(Boolean)[0]);

    function looksLikeName(text) {
        const value = tidy(text);
        if (!value || /[^\p{L}\s.,'’`\-]/u.test(value)) return false;
        const raw = value.split(/[\s.,\-]+/).filter(Boolean);
        if (raw.length > 6 || !raw.every((word) => /^\p{Lu}/u.test(word) || PARTICLES.has(plain(word)))) return false;
        const words = nameWords(value);
        return words.length > 0 && words.some((word) => word.length > 1) && !words.some((word) => word.length > 1 && NOT_NAMES.has(word));
    }

    // "Santos / Cruz" -> two names; null when any part isn't a name.
    function splitNames(text) {
        const parts = tidy(text).split(/\s*(?:\/|&|;|\+|\band\b)\s*/i).filter(Boolean);
        return parts.length && parts.every(looksLikeName) ? parts : null;
    }

    function editDistance(a, b) {
        let row = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i++) {
            const next = [i];
            for (let j = 1; j <= b.length; j++) {
                next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            }
            row = next;
        }
        return row[b.length];
    }

    /**
     * Compares a name in the file with the teacher's profile:
     *   'sure'  last name, and a first name or initial that fits
     *   'bare'  last name only
     *   'maybe' close: a misread letter, a nickname, half of a double surname
     *   'other' same last name but another person's initial
     *   ''      somebody else
     */
    function compareName(text, person) {
        const words = nameWords(text);
        const { last, first } = person;
        if (!words.length) return '';

        const fitsFirst = (word) => first.some((name) => name === word
            || (word.length === 1 && name[0] === word)
            || (word === 'ma' && name === 'maria') || (name === 'ma' && word === 'maria')
            || (word.length >= 3 && name.length >= 3 && (name.startsWith(word) || word.startsWith(name))));
        const judge = (rest) => {
            if (!rest.length) return 'bare';
            if (rest.some(fitsFirst)) return 'sure';
            if (rest[0] === 't') return 'maybe'; // "T. Santos": Teacher, or an initial
            return rest.some((word) => word.length > 1) ? 'maybe' : 'other';
        };

        const at = words.findIndex((_, i) => last.every((word, j) => words[i + j] === word));
        if (at >= 0) {
            const before = words.slice(0, at);
            const after = words.slice(at + last.length);
            if (!after.length) return judge(before);
            if (/-/.test(text) && !/,/.test(text)) return 'maybe'; // "Santos-Reyes"
            if (before.length) return ''; // "Maria Santos Cruz": Santos is the middle name
            const verdict = judge(after);
            return /,/.test(text) || verdict === 'sure' ? verdict : '';
        }
        if (last.length > 1 && last.some((word) => words.includes(word))) return 'maybe';

        // A photo can misread a letter of the last name.
        const own = last.join('');
        const allowed = own.length >= 8 ? 2 : own.length >= 5 ? 1 : 0;
        const ends = [words[words.length - 1], words[0]];
        const near = ends.findIndex((word) => allowed && editDistance(word, own) <= allowed);
        if (near >= 0) return judge(near === 0 ? words.slice(0, -1) : words.slice(1)) === 'other' ? '' : 'maybe';

        // "Teacher Ana" has no last name to compare.
        return isTitled(text) && words.length === 1 && first.includes(words[0]) ? 'maybe' : '';
    }

    // Two people can share a last name, so a verdict depends on who else is listed.
    // Returns a function: name -> true (mine), 'maybe' or false.
    function settleNames(names, person) {
        const verdicts = new Map(names.map((name) => [name, compareName(name, person)]));
        const has = (kind) => [...verdicts.values()].includes(kind);
        const shared = has('other') || [...verdicts].some(([name, verdict]) =>
            verdict === 'maybe' && nameWords(name).some((word) => word === person.last[0]));
        return (name) => {
            const verdict = verdicts.get(name);
            if (verdict === 'sure') return true;
            if (verdict === 'bare') return shared ? 'maybe' : true;
            if (verdict !== 'maybe') return false;
            // With the teacher's full name in the file, "Pedro Santos" is someone else.
            return has('sure') && nameWords(name).some((word) => word === person.last[0]) ? false : 'maybe';
        };
    }

    // ------------------------------------------------------- subject + name

    // Splits "Math (Santos)", "Math - Ms. Santos", "Science Cruz, J." or a cell
    // with the name on its second line. Returns null when there is no name.
    function splitSubjectAndName(value, person) {
        const text = tidy(value);
        if (!text || areaOf(text)) return null;
        const pair = (left, right) => {
            const a = tidy(left).replace(/[\s\-–—/|:,(]+$/, '');
            const b = tidy(right).replace(/^[\s\-–—/|:,]+/, '');
            if (!a || !b) return null;
            const names = splitNames(b);
            if (names && !areaOf(b)) return { subject: a, names, titled: names.some(isTitled) };
            const first = areaOf(b) && splitNames(a); // "Santos - Math"
            return first ? { subject: b, names: first, titled: first.some(isTitled) } : null;
        };

        const bracket = text.match(/^(.+?)\s*[([]([^)\]]+)[)\]]$/);
        if (bracket) return pair(bracket[1], bracket[2]);

        const titled = text.match(TITLE_PATTERN);
        if (titled && titled.index > 0) return pair(text.slice(0, text.length - titled[1].length), titled[1]);

        // Either part can wrap over lines: split after a complete subject if
        // there is one, otherwise take the last line as the name.
        const lines = String(value).split(/\r?\n/).map(tidy).filter(Boolean);
        if (lines.length > 1) {
            const splits = lines.slice(1).map((_, i) => [lines.slice(0, i + 1).join(' '), lines.slice(i + 1).join(' ')]);
            const [head, tail] = splits.find(([first]) => areaOf(first)) || splits[splits.length - 1];
            const found = pair(head, tail);
            if (found) return found;
        }

        const area = leadingArea(text);
        if (area) {
            const rest = text.slice(area.length);
            const grade = rest.match(GRADE_PART)?.[0] || '';
            return pair(text.slice(0, area.length) + grade, rest.slice(grade.length));
        }

        const separator = text.match(/^(.+?)\s*[-–—/|:]\s*(.+)$/);
        if (separator) return pair(separator[1], separator[2]);

        // "Robotics Santos": only the teacher's own last name can be told apart.
        const words = text.split(' ');
        for (let i = 1; i < words.length; i++) {
            const tail = words.slice(i).join(' ');
            if (['bare', 'sure'].includes(compareName(tail, person))) return pair(words.slice(0, i).join(' '), tail);
        }
        return null;
    }

    // --------------------------------------------------------- the four layouts

    const isEvidence = (name, person) => isTitled(name) || compareName(name, person) !== '';

    // 1. The name is in the subject's own cell.
    function namesInCells(entries, person) {
        const found = [];
        entries.forEach((entry) => DAYS.forEach((day) => {
            if (!window.isTeachingSubject(entry.text[day])) return;
            const split = splitSubjectAndName(entry.text[day], person);
            if (split) found.push({ entry, day, ...split });
        }));
        const ownNameIsThere = found.some(({ names }) => names.some((name) => compareName(name, person) !== ''));
        return found.filter(({ titled }) => titled || ownNameIsThere);
    }

    // 2. The names are in the row under the subjects. That row has no time, or
    // repeats the one above when the time cell is merged over both.
    function namesInRowsBelow(entries, rows, columnOf, timeOf, person) {
        const found = [];
        entries.forEach((entry) => {
            const row = rows[entry.rowIndex + 1];
            if (!row) return;
            const time = timeOf(row);
            if (time && time !== entry.time) return;
            const cells = DAYS.map((day) => ({ day, names: splitNames(row[columnOf[day]]), text: tidy(row[columnOf[day]]) })).filter(({ text }) => text);
            if (!cells.length || !cells.every(({ names, text }) => names && !areaOf(text))) return;
            found.push({ entry, rowIndex: entry.rowIndex + 1, cells: cells.filter(({ day }) => window.isTeachingSubject(entry.text[day])) });
        });
        // One short row may just be a signature under the timetable.
        if (found.length === 1 && entries.length > 1 && found[0].cells.length < 3) return [];
        const trusted = found.some(({ cells }) => cells.some(({ names }) => names.some((name) => isEvidence(name, person))));
        return trusted ? found : [];
    }

    // 3. A Teacher column beside the days; with several, each belongs to the day
    // before it.
    function namesInColumns(entries, rows, teacherColumns, columnOf) {
        const found = [];
        entries.forEach((entry) => DAYS.forEach((day) => {
            if (!window.isTeachingSubject(entry.text[day])) return;
            const column = teacherColumns.length === 1
                ? teacherColumns[0]
                : teacherColumns.find((index) => index > columnOf[day] && !DAYS.some((other) => columnOf[other] > columnOf[day] && columnOf[other] < index));
            const names = column === undefined ? null : splitNames(rows[entry.rowIndex][column]);
            if (names) found.push({ entry, day, names });
        }));
        return found;
    }

    // 4. A separate list of subjects and teachers anywhere on the sheet.
    const LIST_SKIP = /advis|prepared|approved|noted|checked|principal|head\s+teacher/i;
    function namesInList(rows, usedCell, subjectsInTimetable, person) {
        const found = [];
        const subjectsIn = (text) => {
            const whole = sameSubjectKey(text);
            if (subjectsInTimetable.has(whole)) return [whole];
            const parts = tidy(text).split(/\s*(?:,|\/|;|&|\band\b)\s*/i).filter(Boolean).map(sameSubjectKey);
            return parts.length > 1 && parts.every((part) => areaOf(part) || subjectsInTimetable.has(part)) ? parts : [];
        };
        let heading = null;
        rows.forEach((row, r) => {
            const cells = row.map((cell, c) => (usedCell(r, c) ? '' : tidy(cell)));
            if (!cells.some(Boolean)) {
                heading = null;
                return;
            }
            const subjectColumn = cells.findIndex((cell) => /^(?:subjects?|learning\s+areas?|asignatura)\b/i.test(cell) && !/teacher|guro/i.test(cell));
            const teacherColumn = cells.findIndex((cell) => /teacher|guro/i.test(cell) && !/advis/i.test(cell) && !looksLikeName(cell.replace(/teacher|guro/ig, '')));
            if (subjectColumn >= 0 && teacherColumn >= 0 && subjectColumn !== teacherColumn) {
                heading = { subjectColumn, teacherColumn };
                return;
            }
            if (heading) {
                const names = splitNames(cells[heading.teacherColumn]);
                const subjects = subjectsIn(cells[heading.subjectColumn]);
                if (names && subjects.length) {
                    subjects.forEach((subject) => found.push({ subject, names, certain: true }));
                    return;
                }
            }
            if (cells.some((cell) => LIST_SKIP.test(cell))) return;
            cells.forEach((cell) => {
                const split = cell && splitSubjectAndName(cell, person);
                if (split) subjectsIn(split.subject).forEach((subject) => found.push({ subject, names: split.names, certain: split.titled }));
            });
            const distinct = [...new Set(cells.filter(Boolean))];
            const subjects = distinct.flatMap(subjectsIn);
            const names = distinct.filter((cell) => !subjectsIn(cell).length && !areaOf(cell)).flatMap((cell) => splitNames(cell) || []);
            if (names.length) subjects.forEach((subject) => found.push({ subject, names, certain: names.some(isTitled) }));
        });
        const ownNameIsThere = found.some(({ names }) => names.some((name) => compareName(name, person) !== ''));
        const list = new Map();
        found.filter(({ certain }) => certain || ownNameIsThere).forEach(({ subject, names }) => {
            list.set(subject, [...new Set([...(list.get(subject) || []), ...names])]);
        });
        return list;
    }

    // The teacher's own program: "Teacher: Maria Santos" above the timetable. The
    // adviser's name there only says whose section it is.
    function isOwnProgram(topRows, person) {
        const mine = (text) => ['sure', 'bare'].includes(compareName(text, person));
        const cells = topRows.flatMap((row) => [...new Set(row.map(tidy))].filter(Boolean).map((cell, i, all) => ({ cell, next: all[i + 1] || '' })));
        const labelled = cells.some(({ cell, next }) => {
            const match = cell.match(/^(?:name\s+of\s+(?:the\s+)?teacher|teacher['’]?s?\s+name|subject\s+teacher|teacher|guro|name|pangalan)\s*(?::|-|$)\s*(.*)$/i);
            if (!match) return false;
            const value = match[1] || next;
            return !/advis/i.test(value) && mine(value);
        });
        const titled = cells.some(({ cell }) => /teacher['’]?s?['’]?\s+(?:class\s+|individual\s+)?(?:program|schedule|load)|individual\s+(?:teacher|teaching|class)/i.test(cell));
        const named = cells.some(({ cell, next }, i) => mine(cell) && !/advis/i.test(cells[i - 1]?.cell || '') && !/advis/i.test(next));
        return { labelled, titled: titled && (labelled || named) };
    }

    // ------------------------------------------------------------------ result

    /**
     * schedule: timetable rows as { time, mon..fri }, changed in place: names are
     * taken out of the subjects and rows that only held names are removed.
     * Returns null when there is nothing to compare, otherwise
     *   status:   'own' | 'found' | 'maybe' | 'notFound' | 'noNames'
     *   subjects: Map of subject -> { subject, mine: true|false|'maybe'|null, teacher }
     */
    window.matchClassProgramTeacher = function ({ rows, schedule, rowIndexes, headerIndex, columnOf, teacherColumns, hasSection, timeOf }, teacher) {
        const person = {
            last: nameWords(teacher?.last),
            first: nameWords(teacher?.first).filter((word) => word.length > 1)
        };
        if (!person.last.length || !schedule.length) return null;

        const entries = schedule.map((row, i) => ({
            row,
            time: row.time,
            rowIndex: rowIndexes[i],
            text: Object.fromEntries(DAYS.map((day) => [day, columnOf[day] === undefined ? '' : rows[rowIndexes[i]][columnOf[day]]]))
        }));

        const ownProgram = () => ({
            status: 'own',
            lastName: tidy(teacher.last),
            subjects: new Map(schedule.flatMap((row) => DAYS.map((day) => row[day])).filter(window.isTeachingSubject)
                .map((subject) => [subjectKey(subject), { subject, mine: true, teacher: '' }]))
        });
        const own = isOwnProgram(rows.slice(0, headerIndex), person);
        if (own.titled) return ownProgram();

        // Rows of names first, so their merged times aren't read as classes.
        const below = namesInRowsBelow(entries, rows, columnOf, timeOf, person);
        const nameRows = new Set(below.map(({ rowIndex }) => rowIndex));
        const classes = entries.filter((entry) => !nameRows.has(entry.rowIndex));
        if (classes.length !== entries.length) schedule.splice(0, schedule.length, ...classes.map(({ row }) => row));

        const cells = new Map(); // "entry day" -> { entry, day, subject, names }
        const slot = (entry, day) => `${entry.rowIndex} ${day}`;
        classes.forEach((entry) => DAYS.forEach((day) => {
            if (window.isTeachingSubject(entry.row[day])) cells.set(slot(entry, day), { entry, day, subject: entry.row[day], names: [] });
        }));
        const inCells = namesInCells(classes, person);
        const setNames = (entry, day, names) => {
            const cell = cells.get(slot(entry, day));
            if (cell && !cell.names.length) cell.names = names;
        };
        inCells.forEach(({ entry, day, subject, names }) => {
            const cell = cells.get(slot(entry, day));
            cell.subject = subject;
            cell.names = names;
        });
        below.forEach(({ entry, cells: named }) => named.forEach(({ day, names }) => setNames(entry, day, names)));
        namesInColumns(classes, rows, teacherColumns, columnOf).forEach(({ entry, day, names }) => setNames(entry, day, names));

        const scheduleRows = new Set(classes.map(({ rowIndex }) => rowIndex));
        const ownColumns = new Set([...Object.values(columnOf), ...teacherColumns]);
        const list = namesInList(rows, (r, c) => r === headerIndex || nameRows.has(r) || (scheduleRows.has(r) && ownColumns.has(c)),
            new Set([...cells.values()].map(({ subject }) => sameSubjectKey(subject))), person);
        const listed = new Set();
        cells.forEach((cell) => {
            const names = list.get(sameSubjectKey(cell.subject));
            if (cell.names.length || !names) return;
            cell.names = names;
            // The list doesn't say which days each of several teachers takes.
            if (names.length > 1) listed.add(cell);
        });

        const isMine = settleNames([...new Set([...cells.values()].flatMap(({ names }) => names))], person);
        cells.forEach((cell) => {
            const verdicts = cell.names.map(isMine);
            if (!verdicts.length) cell.mine = null;
            else if (verdicts.includes(true)) cell.mine = listed.has(cell) ? 'maybe' : true;
            else cell.mine = verdicts.includes('maybe') ? 'maybe' : false;
            cell.who = cell.mine === true ? 'me' : cell.names.map((name) => `${isMine(name)} ${nameWords(name).pop()}`).sort().join();
        });

        if (own.labelled && !(hasSection && [...cells.values()].some(({ mine }) => mine === true))) return ownProgram();

        // Teachers who share a subject keep separate entries, so only one
        // teacher's hours are counted.
        const bySubject = new Map();
        cells.forEach((cell) => {
            const key = subjectKey(cell.subject);
            if (!bySubject.has(key)) bySubject.set(key, []);
            bySubject.get(key).push(cell);
        });
        const subjects = new Map();
        bySubject.forEach((group) => {
            const teachers = new Map(group.filter(({ names }) => names.length).map((cell) => [cell.who, cell]));
            group.forEach((cell) => {
                const named = cell.names.length ? teachers.get(cell.who) : null;
                const split = teachers.size > 1 && named;
                const source = named || (teachers.size === 1 ? [...teachers.values()][0] : null);
                const teacherName = source ? source.names.map(tidy).join(', ') : '';
                const subject = tidy(split ? `${cell.subject} (${teacherName})` : cell.subject);
                cell.entry.row[cell.day] = subject;
                subjects.set(subjectKey(subject), { subject, mine: source ? source.mine : null, teacher: teacherName });
            });
        });

        const values = [...subjects.values()];
        const has = (kind) => values.some(({ mine }) => mine === kind);
        const status = has(true) ? 'found' : has('maybe') ? 'maybe' : has(false) ? 'notFound' : 'noNames';
        return { status, subjects, lastName: tidy(teacher.last) };
    };

    const listWords = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

    // What the review screen says above the subject ticks.
    window.classProgramTeacherNote = function ({ status, subjects, lastName }) {
        const values = [...subjects.values()];
        const named = (kind) => listWords(values.filter(({ mine }) => mine === kind).map(({ subject }) => subject));
        const maybe = values.filter(({ mine }) => mine === 'maybe');
        const maybeText = listWords([...new Set(maybe.map(({ teacher }) => `“${teacher}”`))]);
        if (status === 'own') return 'This class program is in your name, so every subject is ticked. Please check before saving.';
        if (status === 'found') {
            return `We found your name on ${named(true)}, and ticked only ${values.filter(({ mine }) => mine === true).length === 1 ? 'that subject' : 'those subjects'}. Please check before saving.`
                + (maybe.length ? ` ${maybeText} on ${named('maybe')} might also be you. Tick it if so.` : '');
        }
        if (status === 'maybe') return `${maybeText} on ${named('maybe')} might be you, but we can't be sure. Tick the subjects you teach yourself.`;
        if (status === 'notFound') return `This file names the teachers, but we couldn't find “${lastName}”. Tick only the subjects you teach yourself.`;
        return 'We couldn\'t find teachers\' names beside the subjects. Tick only the subjects you teach yourself.';
    };
}());
