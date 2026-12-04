// Class program history: saves the current version before it is replaced, and
// restores a saved one. Rows are private to each teacher (see
// supabase/class_program_history.sql).

const GENERATED_COLUMNS = ['id', 'created_at', 'updated_at'];

function stripGeneratedColumns(rows, overrides) {
    return (rows || []).map((row) => {
        const copy = { ...row };
        GENERATED_COLUMNS.forEach((column) => delete copy[column]);
        return { ...copy, ...overrides };
    });
}

async function fetchCurrentWorkload(teacherId, schoolYear) {
    const db = window.supabaseClient;
    const [teaching, ancillary, profile] = await Promise.all([
        db.from('teaching_loads').select('*').eq('teacher_id', teacherId).eq('school_year', schoolYear),
        db.from('ancillary_duties').select('*').eq('teacher_id', teacherId).eq('school_year', schoolYear),
        db.from('profiles').select('class_program').eq('id', teacherId).single()
    ]);
    const error = teaching.error || ancillary.error || profile.error;
    if (error) throw error;

    return {
        teachingLoads: teaching.data || [],
        ancillaryDuties: ancillary.data || [],
        classProgram: profile.data?.class_program || null
    };
}

// Uploaded file names start with Date.now(), so the newest file is the one that
// produced the data currently in the database.
async function findLatestUpload(teacherId) {
    const { data, error } = await window.supabaseClient.storage
        .from('esf7-files')
        .list(teacherId, { limit: 1, sortBy: { column: 'name', order: 'desc' } });
    if (error || !data?.length) return null;
    return `${teacherId}/${data[0].name}`;
}

/**
 * Saves the teacher's current class program for this school year.
 * Returns the saved workload (also used to roll back a failed replace), or
 * null when there was nothing to save. Throws if the save fails, so callers
 * stop before changing anything.
 */
window.saveClassProgramSnapshot = async function (teacherId, schoolYear, reason = 'replaced') {
    const current = await fetchCurrentWorkload(teacherId, schoolYear);
    if (!current.teachingLoads.length && !current.ancillaryDuties.length && !current.classProgram) {
        return null;
    }

    const { error } = await window.supabaseClient.from('class_program_history').insert({
        teacher_id: teacherId,
        school_year: schoolYear,
        class_program: current.classProgram,
        teaching_loads: current.teachingLoads,
        ancillary_duties: current.ancillaryDuties,
        source_file_path: await findLatestUpload(teacherId),
        reason
    });
    if (error) {
        throw new Error(`Could not save a backup of your current class program, so nothing was changed. (${error.message})`);
    }
    return current;
};

/**
 * Replaces the teacher's workload rows for a school year. If inserting the
 * new rows fails, the previous rows are put back before the error is rethrown.
 */
window.replaceWorkloadRecords = async function (teacherId, schoolYear, teachingLoads, ancillaryDuties, previous) {
    const db = window.supabaseClient;
    const scope = { teacher_id: teacherId, school_year: schoolYear };

    async function writeRows(teaching, ancillary) {
        const { error: teachingDeleteError } = await db.from('teaching_loads').delete().match(scope);
        if (teachingDeleteError) throw teachingDeleteError;
        const { error: ancillaryDeleteError } = await db.from('ancillary_duties').delete().match(scope);
        if (ancillaryDeleteError) throw ancillaryDeleteError;

        if (teaching.length) {
            const { error } = await db.from('teaching_loads').insert(teaching);
            if (error) throw error;
        }
        if (ancillary.length) {
            const { error } = await db.from('ancillary_duties').insert(ancillary);
            if (error) throw error;
        }
    }

    try {
        await writeRows(teachingLoads, ancillaryDuties);
    } catch (err) {
        if (previous) {
            try {
                await writeRows(
                    stripGeneratedColumns(previous.teachingLoads, scope),
                    stripGeneratedColumns(previous.ancillaryDuties, scope)
                );
            } catch (rollbackErr) {
                console.error('Could not put back the previous workload rows:', rollbackErr);
            }
        }
        throw err;
    }
};

/**
 * Restores a saved version. The current version is saved first, so a restore
 * can itself be undone from the history list.
 */
window.restoreClassProgram = async function (historyRow) {
    const teacherId = historyRow.teacher_id;
    const schoolYear = historyRow.school_year;
    const scope = { teacher_id: teacherId, school_year: schoolYear };

    const current = await window.saveClassProgramSnapshot(teacherId, schoolYear, 'restore');
    await window.replaceWorkloadRecords(
        teacherId,
        schoolYear,
        stripGeneratedColumns(historyRow.teaching_loads, scope),
        stripGeneratedColumns(historyRow.ancillary_duties, scope),
        current
    );

    const classProgram = historyRow.class_program || null;
    const profileUpdate = { class_program: classProgram };
    if (classProgram?.section) profileUpdate.advisory_class = classProgram.section;

    const { error } = await window.supabaseClient.from('profiles').update(profileUpdate).eq('id', teacherId);
    if (error) throw error;

    // The dashboard falls back to this cache when the profile has no class program.
    const cacheKey = `kandili_extracted_class_program_${teacherId}`;
    if (classProgram) localStorage.setItem(cacheKey, JSON.stringify(classProgram));
    else localStorage.removeItem(cacheKey);

    const savedOn = new Date(historyRow.saved_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    await window.logActivity?.('class_program.restore', `SY ${schoolYear} · version saved ${savedOn}`);
};
