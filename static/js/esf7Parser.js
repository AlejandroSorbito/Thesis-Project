// static/esf7Parser.js

/**
 * Parses an eSF7 Spreadsheet (XLSX/CSV) and uploads structured workloads to Supabase
 */
async function parseAndUploadESF7(file, teacherId, schoolYear = '2026-2027') {
    if (!file || !teacherId) {
        throw new Error("Missing file or target teacher ID.");
    }

    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = async (e) => {
            try {
                if (typeof XLSX === 'undefined') {
                    throw new Error('The spreadsheet reader is unavailable. Refresh the page and try again.');
                }
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });

                const dataSheetName = workbook.SheetNames.find(name => name.toLowerCase() === 'workload data');
                const worksheet = workbook.Sheets[dataSheetName || workbook.SheetNames[0]];
                const jsonRows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
                const headerIndex = jsonRows.findIndex(row => {
                    const values = row.map(value => String(value).trim().toLowerCase());
                    return values.some(value => value.includes('subject') || value.includes('duty'))
                        && values.some(value => value === 'type')
                        && values.some(value => value.includes('weekly amount') || value.includes('minutes per week'));
                });
                const structuredTemplate = Boolean(dataSheetName && headerIndex >= 0);
                const subjectIndex = structuredTemplate ? jsonRows[headerIndex].findIndex(value => /subject|duty/i.test(String(value))) : 0;
                const gradeIndex = structuredTemplate ? jsonRows[headerIndex].findIndex(value => /grade|section/i.test(String(value))) : 1;
                const amountIndex = structuredTemplate ? jsonRows[headerIndex].findIndex(value => /weekly amount|minutes per week/i.test(String(value))) : 2;
                const typeIndex = structuredTemplate ? jsonRows[headerIndex].findIndex(value => /^type$/i.test(String(value).trim())) : 3;

                const teachingLoads = [];
                const ancillaryDuties = [];

                jsonRows.slice(structuredTemplate ? headerIndex + 1 : 0).forEach((row, rowOffset) => {
                    if (!row || row.length < 2) return;

                    const titleOrCategory = row[subjectIndex]?.toString().trim();
                    const gradeLevel = row[gradeIndex]?.toString().trim() || 'Grade 7';
                    const value = parseFloat(row[amountIndex]) || 0;
                    const rowType = row[typeIndex]?.toString().trim().toLowerCase();

                    if (!titleOrCategory && !row[amountIndex] && !rowType) return;
                    if (structuredTemplate && (!titleOrCategory || value <= 0 || !['teaching', 'ancillary'].includes(rowType))) {
                        const sheetRowNumber = headerIndex + rowOffset + 2;
                        throw new Error(`Workload Data row ${sheetRowNumber} is incomplete. Enter a subject or duty, a positive weekly amount, and Type as Teaching or Ancillary.`);
                    }
                    if (!titleOrCategory || value <= 0) return;

                    if (rowType === 'ancillary' || titleOrCategory.toLowerCase().includes('ancillary') || titleOrCategory.toLowerCase().includes('coordinator')) {
                        ancillaryDuties.push({
                            teacher_id: teacherId,
                            duty_title: titleOrCategory,
                            hours_per_week: value,
                            school_year: schoolYear
                        });
                    } else {
                        teachingLoads.push({
                            teacher_id: teacherId,
                            subject_category: titleOrCategory,
                            grade_level: gradeLevel,
                            minutes_per_week: Math.round(value),
                            school_year: schoolYear
                        });
                    }
                });

                if (teachingLoads.length === 0 && ancillaryDuties.length === 0) {
                    throw new Error('No workload rows were found. Existing records were not changed.');
                }

                const filePath = `${teacherId}/${Date.now()}_${file.name}`;
                const { error: storageError } = await window.supabaseClient.storage
                    .from('esf7-files').upload(filePath, file);
                if (storageError) console.error('Could not archive uploaded spreadsheet:', storageError);

                // Replacement is deliberately scoped to this teacher and school year.
                const { error: teachingDeleteError } = await window.supabaseClient
                    .from('teaching_loads').delete().eq('teacher_id', teacherId).eq('school_year', schoolYear);
                if (teachingDeleteError) throw teachingDeleteError;
                const { error: ancillaryDeleteError } = await window.supabaseClient
                    .from('ancillary_duties').delete().eq('teacher_id', teacherId).eq('school_year', schoolYear);
                if (ancillaryDeleteError) throw ancillaryDeleteError;

                // 2. Insert into teaching_loads
                if (teachingLoads.length > 0) {
                    const { error: tErr } = await window.supabaseClient.from('teaching_loads').insert(teachingLoads);
                    if (tErr) throw tErr;
                }

                // 3. Insert into ancillary_duties
                if (ancillaryDuties.length > 0) {
                    const { error: aErr } = await window.supabaseClient.from('ancillary_duties').insert(ancillaryDuties);
                    if (aErr) throw aErr;
                }

                resolve({
                    success: true,
                    teachingCount: teachingLoads.length,
                    ancillaryCount: ancillaryDuties.length,
                    storageWarning: storageError?.message || null
                });

            } catch (err) {
                console.error("eSF7 Ingestion Error:", err);
                reject(err);
            }
        };

        reader.onerror = (err) => reject(err);
        reader.readAsArrayBuffer(file);
    });
}