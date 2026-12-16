/**
 * Kandili Workload Analytics Engine
 * Calculates teaching loads, ancillary duties, total weekly hours, and risk classification.
 */
// Timetable periods with no class to teach (class programs show vacant periods).
window.VACANT_KEYWORDS = ['vacant', 'free period', 'preparation'];
// Timetable entries that are not teaching time.
window.NON_TEACHING_KEYWORDS = ['flag ceremony', 'health break', 'recess', 'break', 'lunch', ...window.VACANT_KEYWORDS];

// Minutes in one timetable row: the stated minutes, or the length of its time range.
window.scheduleRowMinutes = function (row) {
    return parseInt(row.min, 10) || parseTimeToMinutes(row.time)?.durationMins || 0;
};

const SUBJECT_DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const subjectKey = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// A timetable entry that is teaching time (not empty, not a break).
window.isTeachingSubject = function (name) {
    const lower = subjectKey(name);
    return Boolean(lower) && !window.NON_TEACHING_KEYWORDS.some((keyword) => lower.includes(keyword));
};

// The class program lists every subject the class takes. Its taughtSubjects
// holds the ones this teacher teaches; when it isn't set they teach them all.
// Returns a test for one timetable entry.
window.taughtSubjectFilter = function (classProgram) {
    const list = classProgram?.taughtSubjects;
    if (!Array.isArray(list)) return () => true;
    const taught = new Set(list.map(subjectKey));
    return (subject) => taught.has(subjectKey(subject));
};

// Minutes per week for each subject in the timetable, in the shape of the
// teaching_loads table. Pass taughtSubjects to keep only those subjects.
window.deriveTeachingLoads = function (scheduleMatrix, gradeLevel, taughtSubjects = null) {
    const teaches = window.taughtSubjectFilter({ taughtSubjects });
    const totals = new Map();
    (scheduleMatrix || []).forEach((row) => {
        const minutes = window.scheduleRowMinutes(row);
        SUBJECT_DAY_KEYS.forEach((day) => {
            const subject = String(row[day] ?? '').replace(/\s+/g, ' ').trim();
            if (!window.isTeachingSubject(subject) || !teaches(subject)) return;
            const key = subjectKey(subject);
            const entry = totals.get(key) || { subject_category: subject, grade_level: gradeLevel, minutes_per_week: 0 };
            entry.minutes_per_week += minutes;
            totals.set(key, entry);
        });
    });
    return [...totals.values()].filter((load) => load.minutes_per_week > 0);
};

window.dutyTitle = function (duty) {
    return duty.duty_name || duty.duty_title || duty.name || duty.title || '';
};

// Coordinator-type duties count as special assignments (weighted 2.0 instead of 1.5).
window.isSpecialAssignment = function (duty) {
    const name = window.dutyTitle(duty).toLowerCase();
    return ['coordinator', 'chair', 'paper', 'master teacher', 'sdrrm'].some((word) => name.includes(word));
};

/**
 * Core WLU / JDS Calculation Engine (Global)
 * Based on DO 5, s. 2024 & DM 291, s. 2008
 */
window.calculateWLUDetails = function(teacherProfile) {
    teacherProfile = teacherProfile || {};
    const totalTeachingMins = teacherProfile.teaching_loads?.reduce((sum, item) => sum + (item.minutes_per_week || 0), 0) || 0;
    let teachingHours = totalTeachingMins / 60;

    let ancillaryHours = 0;
    let assignmentHours = 0;
    let ancillaryWLU = 0;
    let assignmentWLU = 0;

    teacherProfile.ancillary_duties?.forEach(duty => {
        const hrs = parseFloat(duty.hours_per_week || duty.hours || 0);
        if (window.isSpecialAssignment(duty)) {
            assignmentHours += hrs;
            assignmentWLU += hrs * 2.0;
        } else {
            ancillaryHours += hrs;
            ancillaryWLU += hrs * 1.5;
        }
    });

    // Fallback to uploaded Class Program when teaching_loads table is empty
    const cp = teacherProfile.class_program;
    if (teachingHours === 0 && cp) {
        const cpMins = window.deriveTeachingLoads(cp.scheduleMatrix, '', cp.taughtSubjects)
            .reduce((sum, load) => sum + load.minutes_per_week, 0);
        if (cpMins > 0) {
            teachingHours = cpMins / 60;
        } else if (parseFloat(cp.coreHours || 0) > 0) {
            teachingHours = parseFloat(cp.coreHours);
        } else if (parseFloat(cp.totalLogged || 0) > 0) {
            teachingHours = parseFloat(cp.totalLogged);
        }

        if (ancillaryHours === 0 && assignmentHours === 0 && parseFloat(cp.ancillaryHours || 0) > 0) {
            ancillaryHours = parseFloat(cp.ancillaryHours);
            ancillaryWLU = ancillaryHours * 1.5;
        }
    }

    const teachingWLU = teachingHours * 1.0;
    const totalHours = parseFloat((teachingHours + ancillaryHours + assignmentHours).toFixed(1));
    const totalJDS = parseFloat((teachingWLU + ancillaryWLU + assignmentWLU).toFixed(2));

    let status = 'OPTIMAL';
    let tierKey = 'optimal';
    let statusClass = 'text-success';

    // No teaching or duty hours at all means nothing was recorded, not a light load.
    if (totalHours === 0) { status = 'NO RECORD'; tierKey = 'norecord'; statusClass = 'text-muted'; }
    else if (totalJDS > 75) { status = 'OVERLOAD'; tierKey = 'overload'; statusClass = 'text-danger'; }
    else if (totalJDS >= 66) { status = 'MAXIMIZED'; tierKey = 'high'; statusClass = 'text-warning'; }
    else if (totalJDS >= 54) { status = 'HIGH'; tierKey = 'high'; statusClass = 'text-warning'; }
    else if (totalJDS >= 36) { status = 'OPTIMAL'; tierKey = 'optimal'; statusClass = 'text-success'; }
    else { status = 'UNDERLOAD'; tierKey = 'underload'; statusClass = 'text-info'; }

    return {
        teachingHours,
        ancillaryHours,
        assignmentHours,
        totalHours,
        teachingWLU,
        ancillaryWLU,
        assignmentWLU,
        totalJDS,
        status,
        tierKey,
        statusClass
    };
};

// Workload level for a WLU (JDS) value, using the same cut-offs as
// calculateWLUDetails. badge is the wl-badge colour to use.
window.workloadLevel = function (wlu) {
    const value = Number(wlu) || 0;
    if (value > 75) return { key: 'overload', label: 'Overload', badge: 'overload' };
    if (value >= 66) return { key: 'maximized', label: 'Maximized', badge: 'high' };
    if (value >= 54) return { key: 'high', label: 'High', badge: 'high' };
    if (value >= 36) return { key: 'optimal', label: 'Optimal', badge: 'optimal' };
    return { key: 'underload', label: 'Underload', badge: 'underload' };
};

// Grade (1-6) a teacher handles, from their grade level, advisory class or
// uploaded class program; null when none of them names a grade.
window.teacherGradeNumber = function (profile) {
    const p = profile || {};
    const cp = p.class_program || {};
    const sources = [p.grade_level, p.advisory_class, cp.gradeLevel, cp.section];
    for (const text of sources) {
        const match = String(text || '').match(/\bgrade\s*([1-6])\b/i) || String(text || '').match(/^\s*([1-6])\s*[-–]/);
        if (match) return Number(match[1]);
    }
    return null;
};

// MBI-ES Risk Index cut-offs, used by every teacher and principal page.
window.RISK_MODERATE_FROM = 40;
window.RISK_HIGH_FROM = 70;

// 'high' | 'moderate' | 'low' for a Risk Index (0-100).
window.riskTierFromIndex = function (riskIndex) {
    const value = Number(riskIndex);
    if (value >= window.RISK_HIGH_FROM) return 'high';
    if (value >= window.RISK_MODERATE_FROM) return 'moderate';
    return 'low';
};

/**
 * Unified Burnout Classification Engine (Latest Assessment Only + Unassessed Tier)
 */
window.classifyBurnoutStatus = function(teacherProfile) {
    const assessments = Array.isArray(teacherProfile?.burnout_assessments)
        ? teacherProfile.burnout_assessments.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        : [];
    const latest = assessments.length > 0 ? assessments[0] : null;

    if (!latest) {
        return {
            hasAssessment: false,
            latestAssessment: null,
            riskIndex: null,
            ee: null,
            dp: null,
            pa: null,
            tier: 'unassessed',
            label: 'UNASSESSED'
        };
    }

    const ee = latest.ee_score != null ? Number(latest.ee_score) : null;
    const dp = latest.dp_score != null ? Number(latest.dp_score) : null;
    const pa = latest.pa_score != null ? Number(latest.pa_score) : null;
    const riskIndex = latest.risk_index != null
        ? parseFloat(latest.risk_index)
        : Math.round(((ee || 0) / 54) * 50 + ((dp || 0) / 30) * 30 + ((48 - (pa || 0)) / 48) * 20);

    const tier = window.riskTierFromIndex(riskIndex);
    const label = { high: 'HIGH RISK', moderate: 'MODERATE RISK', low: 'LOW RISK' }[tier];

    return {
        hasAssessment: true,
        latestAssessment: latest,
        riskIndex,
        ee,
        dp,
        pa,
        tier,
        label
    };
};

/**
 * MBI-ES subscale levels (same cut-offs as the teacher's own report).
 * PA is reversed: a low Personal Accomplishment score is the concern.
 */
window.classifyMbiSubscales = function (ee, dp, pa) {
    const level = (concern, label) => ({ concern, label });
    return {
        ee: ee >= 27 ? level('high', 'High Exhaustion') : ee >= 17 ? level('moderate', 'Moderate Strain') : level('low', 'Balanced Energy'),
        dp: dp >= 13 ? level('high', 'Detachment Warning') : dp >= 7 ? level('moderate', 'Moderate Engagement') : level('low', 'High Engagement'),
        pa: pa >= 32 ? level('low', 'High Accomplishment') : pa >= 22 ? level('moderate', 'Moderate Accomplishment') : level('high', 'Reduced Efficacy')
    };
};

/** "2026 - 2027" or "SY 2026–2027" -> "2026-2027"; '' when there's no year range. */
window.normaliseSchoolYear = function (text) {
    const match = String(text || '').match(/(\d{4})\s*[-–]\s*(\d{4})/);
    return match ? `${match[1]}-${match[2]}` : '';
};

/** The school year in progress; a school year starts in June. */
window.currentSchoolYear = function () {
    const now = new Date();
    const start = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
    return `${start}-${start + 1}`;
};

/**
 * A copy of a teacher profile holding only one school year's workload rows.
 * The class program (used when there are no rows) is kept only if it belongs
 * to that year or has no year.
 */
window.forSchoolYear = function (profile, schoolYear) {
    const year = window.normaliseSchoolYear(schoolYear);
    const inYear = (row) => window.normaliseSchoolYear(row.school_year) === year;
    const programYear = window.normaliseSchoolYear(profile.class_program?.schoolYear);
    return {
        ...profile,
        teaching_loads: (profile.teaching_loads || []).filter(inYear),
        ancillary_duties: (profile.ancillary_duties || []).filter(inYear),
        class_program: !programYear || programYear === year ? profile.class_program : null
    };
};

// Pages mark where the school year is shown with data-school-year.
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-school-year]').forEach((el) => {
        el.textContent = window.currentSchoolYear();
    });
});

/**
 * One teacher's profile with this school year's workload rows, for the
 * principal's report pages. Pass schoolYear null to keep every year's rows.
 * Refuses teachers outside the principal's school. Burnout results are never
 * loaded with a profile; principals get them from static/js/schoolBurnout.js.
 */
window.fetchTeacherForPrincipal = async function (teacherId, schoolYear = window.currentSchoolYear()) {
    if (!window.supabaseClient) return { teacher: null, error: 'Supabase client not loaded.' };
    if (!teacherId) return { teacher: null, error: 'No teacher selected. Open this report from the directory.' };

    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session?.user) return { teacher: null, error: 'No active session found.' };

    const [{ data: viewer }, { data: teacher, error }] = await Promise.all([
        window.supabaseClient.from('profiles').select('role, school, assigned_institution, first_name, last_name').eq('id', session.user.id).single(),
        window.supabaseClient
            .from('profiles')
            .select(`
                *,
                teaching_loads ( * ),
                ancillary_duties ( * )
            `)
            .eq('id', teacherId)
            .maybeSingle()
    ]);

    if (error) return { teacher: null, error: error.message };
    if (!teacher || (teacher.role || '').toLowerCase() !== 'teacher') {
        return { teacher: null, error: 'Teacher not found.' };
    }
    const viewerSchool = viewer?.school || viewer?.assigned_institution || null;
    if ((viewer?.role || '').toLowerCase() === 'principal' && viewerSchool && teacher.school !== viewerSchool) {
        return { teacher: null, error: 'This teacher is not in your school.' };
    }
    return { teacher: schoolYear ? window.forSchoolYear(teacher, schoolYear) : teacher, viewer, schoolYear, error: null };
};

/**
 * Teachers in the principal's school with this school year's workload rows,
 * for the principal dashboard and directories.
 */
window.fetchScopedTeachersForPrincipal = async function (schoolYear = window.currentSchoolYear()) {
    if (!window.supabaseClient) {
        return { school: null, teachers: [], error: 'Supabase client not loaded.' };
    }
    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (sessionError || !session?.user) {
        return { school: null, teachers: [], error: 'No active session found.' };
    }

    const { data: userProfile } = await window.supabaseClient
        .from('profiles')
        .select('role, school, assigned_institution')
        .eq('id', session.user.id)
        .single();

    const role = (userProfile?.role || '').toLowerCase();
    const school = userProfile?.school || userProfile?.assigned_institution || null;

    if (role === 'principal' && !school) {
        return { school: null, teachers: [], error: 'No school assigned to your profile. Please contact Admin.' };
    }

    let query = window.supabaseClient
        .from('profiles')
        .select(`
            id, first_name, last_name, department, role, teacher_code, school, class_program,
            teaching_loads ( minutes_per_week, school_year ),
            ancillary_duties ( * )
        `)
        .eq('role', 'teacher');

    if (school) {
        query = query.eq('school', school);
    }

    const { data: teachers, error } = await query;
    if (error) {
        return { school, schoolYear, teachers: [], error: error.message };
    }

    return { school, schoolYear, teachers: (teachers || []).map((t) => window.forSchoolYear(t, schoolYear)), error: null };
};

/**
 * Parses a class program time range into minutes since midnight.
 * Input examples: "7:00 - 7:20", "11:00 - 1:00", "2:00 - 3:00 PM"
 */
function parseTimeToMinutes(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return null;
    const parts = timeStr.split('-');
    if (parts.length < 2) return null;

    function parseSingleTime(str) {
        let s = str.trim().toUpperCase();
        const isPM = s.includes('PM');
        const isAM = s.includes('AM');
        s = s.replace(/(AM|PM)/g, '').trim();
        const colonParts = s.split(':');
        if (colonParts.length === 0 || !colonParts[0]) return null;
        let h = parseInt(colonParts[0], 10);
        let m = colonParts.length > 1 ? parseInt(colonParts[1], 10) : 0;
        if (isNaN(h)) return null;
        if (isNaN(m)) m = 0;

        if (isPM && h < 12) h += 12;
        else if (isAM && h === 12) h = 0;
        else if (!isPM && !isAM) {
            // DepEd typical elementary timetable: 1:00-6:00 are PM
            if (h >= 1 && h <= 6) h += 12;
        }
        return h * 60 + m;
    }

    const startMins = parseSingleTime(parts[0]);
    let endMins = parseSingleTime(parts[1]);
    if (startMins === null || endMins === null) return null;

    // Handle cross-noon wrap (e.g., 11:00 - 1:00)
    if (endMins < startMins && endMins + 720 > startMins) {
        endMins += 720;
    }

    const durationMins = Math.max(0, endMins - startMins);
    return { startMins, endMins, durationMins };
}

/**
 * Computes the Workload Strain Index (WSI) from a class program.
 */
function calculateWSI(data) {
    if (!data || !data.scheduleMatrix || !Array.isArray(data.scheduleMatrix) || data.scheduleMatrix.length === 0) {
        return null;
    }

    let minStart = Infinity;
    let maxEnd = -Infinity;
    let teachingMins = 0;
    let breakMins = 0;
    let afterHoursMins = 0;

    const breakKeywords = ['break', 'recess', 'lunch'];
    // Periods of subjects another teacher takes are not this teacher's teaching
    // time; with a subject list, a period counts for the days they teach it.
    const teaches = window.taughtSubjectFilter(data);
    const hasSubjectList = Array.isArray(data.taughtSubjects);
    const isVacant = (cell) => window.VACANT_KEYWORDS.some((keyword) => String(cell || '').toLowerCase().includes(keyword));

    data.scheduleMatrix.forEach(row => {
        const timeObj = parseTimeToMinutes(row.time);
        if (!timeObj) return;

        const { startMins, endMins, durationMins } = timeObj;
        if (startMins < minStart) minStart = startMins;
        if (endMins > maxEnd) maxEnd = endMins;

        const rowText = `${row.mon || ''} ${row.tue || ''} ${row.wed || ''} ${row.thu || ''} ${row.fri || ''} ${row.time || ''}`.toLowerCase();
        const isBreak = breakKeywords.some(keyword => rowText.includes(keyword));
        const isAfterHours = startMins >= (16 * 60); // 16:00 (4:00 PM)

        if (isBreak) {
            breakMins += durationMins;
        } else if (isAfterHours) {
            afterHoursMins += durationMins;
        } else if (hasSubjectList) {
            const taughtDays = SUBJECT_DAY_KEYS.filter((day) => window.isTeachingSubject(row[day]) && teaches(row[day])).length;
            teachingMins += durationMins * taughtDays / SUBJECT_DAY_KEYS.length;
        } else {
            // Vacant periods are not teaching time, on the days they are vacant.
            const vacantDays = SUBJECT_DAY_KEYS.filter((day) => isVacant(row[day])).length;
            teachingMins += durationMins * (SUBJECT_DAY_KEYS.length - vacantDays) / SUBJECT_DAY_KEYS.length;
        }
    });

    if (minStart === Infinity || maxEnd === -Infinity) return null;

    const schoolStart = minStart;
    const schoolEnd = maxEnd;
    const baseHours = Math.max(0, (schoolEnd - schoolStart) / 60);

    // Multipliers based on DepEd research
    const baseScore = baseHours * 1.0;
    const overloadHours = Math.max(0, (teachingMins / 60) - 6);
    const overloadScore = overloadHours * 2.0;
    const afterHoursScore = (afterHoursMins / 60) * 3.0;
    const prepScore = (teachingMins / 60) * 0.5;
    const breakBuffer = (breakMins / 60) * 0.5;

    const dailyWSI = baseScore + overloadScore + afterHoursScore + prepScore - breakBuffer;
    const weeklyWSI = Math.max(0, dailyWSI * 5);

    // Risk Level determination
    let riskLevel = 'Low Risk';
    if (weeklyWSI > 80) {
        riskLevel = 'Critical Risk';
    } else if (weeklyWSI >= 61) {
        riskLevel = 'High Risk';
    } else if (weeklyWSI >= 41) {
        riskLevel = 'Moderate Risk';
    }

    return {
        schoolStart,
        schoolEnd,
        baseHours,
        teachingMins,
        breakMins,
        afterHoursMins,
        overloadHours,
        dailyWSI,
        weeklyWSI,
        riskLevel
    };
}
