/**
 * Saves a class program the teacher has reviewed (see classProgramImport.js):
 * backs up the current version, archives the uploaded file, replaces this
 * school year's workload rows and updates the profile.
 */
async function saveClassProgram(file, teacherId, reviewed) {
    const { schoolYear, classProgram, keepCurrentProgram } = reviewed;
    const scope = { teacher_id: teacherId, school_year: schoolYear };
    const teachingLoads = reviewed.teachingLoads.map((load) => ({ ...load, ...scope }));
    const ancillaryDuties = reviewed.ancillaryDuties.map((duty) => ({ ...duty, ...scope }));

    // Save the current version first. This must run before the new file is
    // archived so the backup links to the old file.
    const previous = await window.saveClassProgramSnapshot(teacherId, schoolYear, 'replaced');

    const filePath = `${teacherId}/${Date.now()}_${file.name}`;
    const { error: storageError } = await window.supabaseClient.storage
        .from('esf7-files').upload(filePath, file);
    if (storageError) console.error('Could not archive the uploaded file:', storageError);

    // Replacement is scoped to this teacher and school year.
    await window.replaceWorkloadRecords(teacherId, schoolYear, teachingLoads, ancillaryDuties, previous);

    // A Workload Data sheet has no timetable, so the saved one stays.
    if (!keepCurrentProgram) {
        const { error } = await window.supabaseClient
            .from('profiles')
            .update({ class_program: classProgram, advisory_class: classProgram.section || null })
            .eq('id', teacherId);
        if (error) throw error;
        localStorage.setItem(`kandili_extracted_class_program_${teacherId}`, JSON.stringify(classProgram));
    }
    await window.logActivity?.('class_program.upload', `SY ${schoolYear} · ${file.name}`);

    return {
        teachingCount: teachingLoads.length,
        ancillaryCount: ancillaryDuties.length,
        snapshotSaved: Boolean(previous),
        storageWarning: storageError?.message || null
    };
}
