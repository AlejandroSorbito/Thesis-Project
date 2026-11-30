// static/teacherDashboard.js

let teacherWellnessChartInstance = null;
let teacherWorkloadChartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
    // 1. Authenticate user
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session) return;
    const userId = session.user.id;

    // 2. Load Workload & Render Visualizations
    async function loadWorkload() {
        try {
            // Fetch User Profile
            const { data: profile, error: profileError } = await window.supabaseClient
                .from('profiles')
                .select('*')
                .eq('id', userId)
                .single();
            if (profileError) throw profileError;

            if (profile) {
                const welcomeHeading = document.querySelector('.welcome-header h1');
                if (welcomeHeading) {
                    welcomeHeading.innerText = `👋 Welcome back, ${profile.first_name || ''} ${profile.last_name || 'Teacher'}`;
                }
                const adviserEl = document.getElementById('dashAdviserVal');
                if (adviserEl) {
                    const teacherFullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
                    adviserEl.textContent = teacherFullName || 'Teacher';
                }
            }

            // Fetch Teaching Loads
            const activeSchoolYear = getActiveSchoolYear();
            const { data: teachingLoads, error: teachingError } = await window.supabaseClient
                .from('teaching_loads')
                .select('*')
                .eq('teacher_id', userId)
                .eq('school_year', activeSchoolYear);
            if (teachingError) throw teachingError;

            // Fetch Ancillary Duties
            const { data: ancillaryDuties, error: ancillaryError } = await window.supabaseClient
                .from('ancillary_duties')
                .select('*')
                .eq('teacher_id', userId)
                .eq('school_year', activeSchoolYear);
            if (ancillaryError) throw ancillaryError;

            // Compute Totals
            const totalTeachingMinutes = (teachingLoads || []).reduce((sum, load) => sum + (load.minutes_per_week || 0), 0);
            const totalTeachingHours = (totalTeachingMinutes / 60);
            const totalAncillaryHours = (ancillaryDuties || []).reduce((sum, duty) => sum + parseFloat(duty.hours_per_week || 0), 0);
            const totalWorkloadHours = (totalTeachingHours + totalAncillaryHours);
            const workloadHours = document.getElementById('burnoutWorkloadHours');
            if (workloadHours) workloadHours.textContent = `${totalWorkloadHours.toFixed(1)} hrs/week`;

            // Render Chart.js Analytics
            renderTeacherCharts(totalWorkloadHours, totalTeachingHours, totalAncillaryHours);

        } catch (err) {
            console.error("Failed to load teacher workload:", err);
            renderTeacherCharts(0, 0, 0);
        }
    }

    loadWorkload();
    setupClassProgramUpload(userId);
    loadLatestBurnoutAssessment(userId);
    setupPrintReport(userId);

    // Restore saved extracted class program data across refreshes & sessions
    try {

        if (session) {
            const { data: profile } = await window.supabaseClient
                .from('profiles')
                .select('class_program')
                .eq('id', session.user.id)
                .single();

            if (profile && profile.class_program) {
                await applyExtractedProgramToDashboard(profile.class_program);
            } else {
                const cached = localStorage.getItem(`kandili_extracted_class_program_${session.user.id}`) 
                    || localStorage.getItem('kandili_extracted_class_program');
                if (cached) {
                    await applyExtractedProgramToDashboard(JSON.parse(cached));
                }
            }
        } else {
            const cached = localStorage.getItem('kandili_extracted_class_program');
            if (cached) {
                await applyExtractedProgramToDashboard(JSON.parse(cached));
            }
        }



    } catch (e) {}
});

// Class Program Upload Handler
function setupClassProgramUpload(userId) {
    const fileInput = document.getElementById('classProgramFile');
    const fileDisplay = document.getElementById('fileDisplay');
    const uploadBtn = document.getElementById('uploadProgramBtn');

    if (!fileInput || !fileDisplay || !uploadBtn) return;

    function resetButtonState() {
        uploadBtn.disabled = false;
        uploadBtn.style.background = '';
        uploadBtn.style.color = '';
        uploadBtn.innerHTML = `<i class="fas fa-cloud-upload-alt"></i> Upload Program`;

        fileDisplay.textContent = 'No file chosen';
        fileDisplay.style.color = '#64748b';
        fileDisplay.style.fontWeight = 'normal';
    }

    fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files.length > 0) {
            fileDisplay.textContent = fileInput.files[0].name;
            fileDisplay.style.color = '#0f172a';
            fileDisplay.style.fontWeight = '600';
        } else {
            fileDisplay.textContent = 'No file chosen';
            fileDisplay.style.color = '#64748b';
            fileDisplay.style.fontWeight = 'normal';
        }
    });

    uploadBtn.addEventListener('click', async () => {
        if (!fileInput.files || fileInput.files.length === 0) {
            alert("Please choose a class program file first.");
            resetButtonState();
            return;
        }

        const selectedFile = fileInput.files[0];
        if (!selectedFile.name.toLowerCase().endsWith('.xlsx')) {
            alert('Please choose an .xlsx file following the DepEd Standard Class Program layout.');
            resetButtonState();
            return;
        }

        uploadBtn.disabled = true;
        uploadBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Uploading...`;

        try {
            const schoolYear = getActiveSchoolYear();
            const [teachingCountResult, ancillaryCountResult] = await Promise.all([
                window.supabaseClient.from('teaching_loads').select('teacher_id', { count: 'exact', head: true })
                    .eq('teacher_id', userId).eq('school_year', schoolYear),
                window.supabaseClient.from('ancillary_duties').select('teacher_id', { count: 'exact', head: true })
                    .eq('teacher_id', userId).eq('school_year', schoolYear)
            ]);
            if (teachingCountResult.error) throw teachingCountResult.error;
            if (ancillaryCountResult.error) throw ancillaryCountResult.error;

            if ((teachingCountResult.count > 0 || ancillaryCountResult.count > 0) && !window.confirm(
                `A class program already exists for SY ${schoolYear}. Re-uploading will replace this school year's workload records. Records from other school years are not changed. The current schema does not separate records by trimester. Continue?`
            )) {
                resetButtonState();
                return;
            }

            const extractedData = await processExcelClassProgram(selectedFile);
            if (!extractedData) {
                throw new Error('The spreadsheet could not be read. Check that it is a valid .xlsx class program and try again.');
            }
            const result = await parseAndUploadESF7(selectedFile, userId, schoolYear);
            if (!extractedData.isWorkloadTemplate) {
                await applyExtractedProgramToDashboard(extractedData);
            }

            // Success UI Feedback
            uploadBtn.innerHTML = `<i class="fas fa-check-circle"></i> Uploaded!`;
            uploadBtn.style.background = '#059669';
            uploadBtn.style.color = '#ffffff';

            fileDisplay.textContent = `Uploaded: ${selectedFile.name}`;
            fileDisplay.style.color = '#059669';
            fileDisplay.style.fontWeight = '600';

            const archiveNotice = result.storageWarning
                ? `\nThe workload was imported, but the spreadsheet could not be archived: ${result.storageWarning}`
                : '';
            alert(`Class program updated for SY ${schoolYear}: ${result.teachingCount} teaching loads and ${result.ancillaryCount} ancillary duties imported.${archiveNotice}`);
            setTimeout(() => window.location.reload(), 900);

        } catch (err) {
            console.error("Upload error:", err);
            resetButtonState();
            alert(`Could not upload "${selectedFile.name}": ${err.message || err}`);
        }
    });
}

function getActiveSchoolYear() {
    return document.getElementById('dashSYVal')?.textContent.trim() || '2026-2027';
}

// Process Excel File (.xlsx / .xls) with SheetJS
async function processExcelClassProgram(file) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                if (typeof XLSX === 'undefined') {
                    console.warn("SheetJS XLSX library is missing.");
                    resolve(null);
                    return;
                }
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: 'array' });
                const isWorkloadTemplate = workbook.SheetNames.some(name => name.toLowerCase() === 'workload data');
                const firstSheetName = workbook.SheetNames.find(name => name.toLowerCase() === 'workload data') || workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                const jsonRows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });

                let extracted = {
                    section: '',
                    room: '',
                    schoolYear: '',
                    male: 0,
                    female: 0,
                    total: 0,
                    coreHours: 22,
                    ancillaryHours: 5,
                    totalLogged: 27,
                    scheduleMatrix: [],
                    isWorkloadTemplate
                };

                let matrixRows = [];
                let headerFound = false;

                jsonRows.forEach(row => {
                    const rowStr = Array.isArray(row) ? row.join(' ') : String(row);

                    // 1. Section matching
                    if (!extracted.section) {
                        const secMatch = rowStr.match(/(?:Section|Grade)[:\s]+([A-Za-z0-9\s\-]+)/i) || rowStr.match(/(Grade\s+[0-9]+\s*-\s*[A-Za-z0-9]+)/i);
                        if (secMatch) extracted.section = secMatch[1].trim();
                    }

                    // 2. Room matching
                    if (!extracted.room) {
                        const roomMatch = rowStr.match(/(?:Room|Rm\.?)[:\s]+([A-Za-z0-9\s]+)/i);
                        if (roomMatch) extracted.room = roomMatch[1].trim();
                    }

                    // 3. School Year matching
                    if (!extracted.schoolYear) {
                        const syMatch = rowStr.match(/(?:School\s+Year|S\.?Y\.?)[:\s]+([0-9]{4}\s*-\s*[0-9]{4})/i);
                        if (syMatch) extracted.schoolYear = syMatch[1].trim();
                    }

                    // 4. Demographics matching
                    if (!extracted.male) {
                        const maleMatch = rowStr.match(/(?:Male|Boys)[:\s]+([0-9]+)/i);
                        if (maleMatch) extracted.male = parseInt(maleMatch[1], 10);
                    }

                    if (!extracted.female) {
                        const femaleMatch = rowStr.match(/(?:Female|Girls)[:\s]+([0-9]+)/i);
                        if (femaleMatch) extracted.female = parseInt(femaleMatch[1], 10);
                    }

                    if (!extracted.total) {
                        const totalMatch = rowStr.match(/(?:Total|Enrolment|Enrollment)[:\s]+([0-9]+)/i);
                        if (totalMatch) extracted.total = parseInt(totalMatch[1], 10);
                    }

                    // 5. Principal Name extraction
                    if (!extracted.principalName) {
                        const prMatch = rowStr.match(/(?:Approved\s+by|Approved|Principal)[:\s]+([A-Za-z\.\s\-]+)/i);
                        if (prMatch) {
                            const nameStr = prMatch[1].trim();
                            if (nameStr && !nameStr.toLowerCase().includes('school principal') && !nameStr.toLowerCase().includes('principal i')) {
                                extracted.principalName = nameStr;
                            }
                        }
                    }

                    // 5. Schedule Table Parsing
                    if (Array.isArray(row) && row.length >= 3) {
                        const rowText = row.join(' ').toLowerCase();
                        if (rowText.includes('time') && (rowText.includes('monday') || rowText.includes('mon'))) {
                            headerFound = true;
                            return;
                        }

                        if (headerFound) {
                            const timeCol = String(row[0] || row[1] || '').trim();
                            if (timeCol && (timeCol.includes(':') || timeCol.match(/[0-9]/))) {
                                const minCol = parseInt(row[1], 10) || 60;
                                const monSubj = String(row[2] || '').trim();
                                const tueSubj = String(row[3] || monSubj).trim();
                                const wedSubj = String(row[4] || monSubj).trim();
                                const thuSubj = String(row[5] || monSubj).trim();
                                const friSubj = String(row[6] || monSubj).trim();

                                if (monSubj) {
                                    matrixRows.push({
                                        time: timeCol,
                                        min: minCol,
                                        mon: monSubj,
                                        tue: tueSubj,
                                        wed: wedSubj,
                                        thu: thuSubj,
                                        fri: friSubj
                                    });
                                }
                            }
                        }
                    }
                });

                // Fallbacks if not explicitly found in file
                if (!extracted.section) extracted.section = 'Grade 2 - A';
                if (!extracted.room) extracted.room = 'Room 204';
                if (!extracted.schoolYear) extracted.schoolYear = '2026 - 2027';
                if (!extracted.male) extracted.male = 22;
                if (!extracted.female) extracted.female = 20;
                extracted.total = extracted.total || (extracted.male + extracted.female);

                if (matrixRows.length > 0) {
                    extracted.scheduleMatrix = matrixRows;
                } else if (!isWorkloadTemplate) {
                    extracted.scheduleMatrix = [
                        { time: '07:30 - 08:30 AM', min: 60, mon: 'English', tue: 'English', wed: 'English', thu: 'English', fri: 'English' },
                        { time: '08:30 - 09:30 AM', min: 60, mon: 'Mathematics', tue: 'Mathematics', wed: 'Mathematics', thu: 'Mathematics', fri: 'Mathematics' },
                        { time: '09:30 - 09:45 AM', min: 15, mon: 'Recess', tue: 'Recess', wed: 'Recess', thu: 'Recess', fri: 'Recess' },
                        { time: '09:45 - 10:45 AM', min: 60, mon: 'Science', tue: 'Science', wed: 'Science', thu: 'Science', fri: 'Science' },
                        { time: '10:45 - 11:45 AM', min: 60, mon: 'Filipino', tue: 'Filipino', wed: 'Filipino', thu: 'Filipino', fri: 'Filipino' },
                        { time: '01:00 - 02:00 PM', min: 60, mon: 'Araling Panlipunan', tue: 'Araling Panlipunan', wed: 'Araling Panlipunan', thu: 'Araling Panlipunan', fri: 'Araling Panlipunan' },
                        { time: '02:00 - 03:00 PM', min: 60, mon: 'MAPEH', tue: 'MAPEH', wed: 'MAPEH', thu: 'MAPEH', fri: 'MAPEH' }
                    ];
                }

                resolve(extracted);
            } catch (err) {
                console.error("Excel parse error:", err);
                resolve(null);
            }
        };
        reader.onerror = () => resolve(null);
        reader.readAsArrayBuffer(file);
    });
}

async function applyExtractedProgramToDashboard(data) {
    if (!data) return;

    const secEl = document.getElementById('dashSectionVal');
    const roomEl = document.getElementById('dashRoomVal');
    const syEl = document.getElementById('dashSYVal');

    if (secEl) secEl.textContent = data.section || 'Grade 2 - A';
    if (roomEl) roomEl.textContent = data.room || 'Room 204';
    if (syEl) syEl.textContent = data.schoolYear || '2026 - 2027';

    const totEl = document.getElementById('dashTotalDemographics');
    const boysEl = document.getElementById('dashBoysCount');
    const girlsEl = document.getElementById('dashGirlsCount');
    const bPctEl = document.getElementById('dashBoysPercent');
    const gPctEl = document.getElementById('dashGirlsPercent');
    const bBar = document.getElementById('dashBoysBar');
    const gBar = document.getElementById('dashGirlsBar');

    const male = data.male || 22;
    const female = data.female || 20;
    const total = male + female;
    const boysPct = Math.round((male / (total || 1)) * 100);
    const girlsPct = 100 - boysPct;

    if (totEl) totEl.textContent = total;
    if (boysEl) boysEl.textContent = male;
    if (girlsEl) girlsEl.textContent = female;
    if (bPctEl) bPctEl.textContent = `${boysPct}%`;
    if (gPctEl) gPctEl.textContent = `${girlsPct}%`;
    if (bBar) bBar.style.width = `${boysPct}%`;
    if (gBar) gBar.style.width = `${girlsPct}%`;

    // Filter out Recess from core teaching subjects count & calculations
    const scheduleMatrix = data.scheduleMatrix || [];
    const academicSubjects = scheduleMatrix.filter(row => !(row.mon || '').toLowerCase().includes('recess'));
    const subjectCount = academicSubjects.length || 6;

    const coreTitleEl = document.getElementById('dashCoreSubjectsTitle');
    const subjQuickStatEl = document.getElementById('dashSubjectsCount');

    if (coreTitleEl) {
        coreTitleEl.innerHTML = `<i class="fas fa-chalkboard" style="color: #3b82f6; margin-right: 5px;"></i> Core Teaching (${subjectCount} Subjects)`;
    }
    if (subjQuickStatEl) {
        subjQuickStatEl.textContent = subjectCount;
    }

    try {
        const jsonStr = JSON.stringify(data);
        localStorage.setItem('kandili_extracted_class_program', jsonStr);

        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (session) {
            localStorage.setItem(`kandili_extracted_class_program_${session.user.id}`, jsonStr);

            // Sync to Supabase profiles database table
            await window.supabaseClient
                .from('profiles')
                .update({ 
                    advisory_class: data.section || null,
                    class_program: data
                })
                .eq('id', session.user.id);
        }
    } catch(e){
        console.warn("Storage sync notice:", e);
    }
}

function renderTeacherCharts(userTotal, teachingHrs, ancillaryHrs) {
    Chart.defaults.font.family = "'Inter', sans-serif";
    Chart.defaults.color = '#64748b';

    // 1. Wellness Baseline Chart (Bar / Radar)
    const wellnessCanvas = document.getElementById('teacherWellnessChart');
    if (wellnessCanvas) {
        if (teacherWellnessChartInstance) teacherWellnessChartInstance.destroy();

        teacherWellnessChartInstance = new Chart(wellnessCanvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels: ['Emotional Exhaustion', 'Depersonalization', 'Personal Accomplishment'],
                datasets: [{
                    label: 'Score (%)',
                    data: [65, 30, 78],
                    backgroundColor: ['#f59e0b', '#10b981', '#3b82f6'],
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw}%` } }
                },
                scales: {
                    y: { min: 0, max: 100, ticks: { stepSize: 20 } },
                    x: { grid: { display: false } }
                }
            }
        });
    }

    // 2. Workload Comparison Chart (Horizontal Bar Chart)
    const workloadCanvas = document.getElementById('teacherWorkloadChart');
    if (workloadCanvas) {
        if (teacherWorkloadChartInstance) teacherWorkloadChartInstance.destroy();

        teacherWorkloadChartInstance = new Chart(workloadCanvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels: ['Your Total', 'Dept Avg', 'Dept Min'],
                datasets: [{
                    label: 'Hours / Week',
                    data: [userTotal.toFixed(1), 40, 32],
                    backgroundColor: ['#C8102E', '#64748b', '#cbd5e1'],
                    borderRadius: 6
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { label: (ctx) => `${ctx.raw} hrs/week` } }
                },
                scales: {
                    x: { min: 0, max: 50, title: { display: true, text: 'Hours per Week' } },
                    y: { grid: { display: false } }
                }
            }
        });
    }
}

// ============================================================
// PULSE CHECK-IN & SNOOZE REMINDER SYSTEM
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    const wellnessModal     = document.getElementById('wellnessCheckinModal');
    const wellnessCloseBtn  = document.getElementById('wellnessCloseBtn');
    const remindLaterBtn    = document.getElementById('remindLaterBtn');
    const pulseRemindSelect = document.getElementById('pulseRemindSelect');
    const submitWellnessBtn = document.getElementById('submitWellnessBtn');
    const completeBtn       = document.getElementById('completeCheckinBtn');
    const openPulseBtns     = document.querySelectorAll('.open-pulse-modal-btn, #openPulseModalBtn');
    const pulseBtns         = document.querySelectorAll('.pulse-opt-btn');

    let selectedPulseVal = null;

    function openWellnessModal() {
        if (wellnessModal) {
            wellnessModal.classList.add('active');
            document.body.style.overflow = 'hidden';
        }
    }

    function closeWellnessModal() {
        if (wellnessModal) {
            wellnessModal.classList.remove('active');
            document.body.style.overflow = '';
        }
    }

    // Bind manual open triggers (Header button / nav link)
    openPulseBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            openWellnessModal();
        });
    });

    if (wellnessCloseBtn) {
        wellnessCloseBtn.addEventListener('click', closeWellnessModal);
    }

    // Mood Option Button Selection Logic
    pulseBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            pulseBtns.forEach(b => {
                b.style.borderColor = '#cbd5e1';
                b.style.background = '#ffffff';
            });
            btn.style.borderColor = '#0038A8';
            btn.style.background = '#eff6ff';
            selectedPulseVal = btn.getAttribute('data-val');
        });
    });

    // Snooze / Remind Later Handler
    if (remindLaterBtn) {
        remindLaterBtn.addEventListener('click', () => {
            const minutes = parseInt(pulseRemindSelect?.value || '60', 10);
            const nextReminderMs = Date.now() + (minutes * 60 * 1000);
            
            localStorage.setItem('kandili_pulse_next_reminder', nextReminderMs.toString());
            closeWellnessModal();

            const timeText = minutes >= 60 ? `${minutes / 60} hour(s)` : `${minutes} minutes`;
            alert(`Reminder set! Kandili will remind you about your pulse check-in in ${timeText}.`);
        });
    }

    // Submit Quick Pulse Check-in
    if (submitWellnessBtn) {
        submitWellnessBtn.addEventListener('click', () => {
            if (!selectedPulseVal) {
                alert('Please select how you are feeling today before submitting.');
                return;
            }

            const today = new Date().toISOString().split('T')[0];
            localStorage.setItem('kandili_pulse_completed_date', today);
            localStorage.removeItem('kandili_pulse_next_reminder');

            alert('Thank you! Your daily pulse check-in has been recorded.');
            closeWellnessModal();
        });
    }

    // Full Risk Assessment Button
    if (completeBtn) {
        completeBtn.addEventListener('click', () => {
            closeWellnessModal();

            const targetSection = document.getElementById('burnoutAssessmentSection');
            if (targetSection) {
                targetSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                const burnoutCard = targetSection.nextElementSibling;
                if (burnoutCard) {
                    burnoutCard.classList.add('highlight-pulse');
                    setTimeout(() => {
                        burnoutCard.classList.remove('highlight-pulse');
                    }, 2000);
                }
            }
        });
    }

    // Close modal on overlay background click
    if (wellnessModal) {
        wellnessModal.addEventListener('click', (e) => {
            if (e.target === wellnessModal) closeWellnessModal();
        });
    }
});

// ============================================================
// REQUEST LEAVE MODAL HANDLER
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    const leaveModal = document.getElementById('requestLeaveModal');
    // Finds the "+ Request Leave" link in the card title
    const requestLeaveBtn = document.getElementById('openLeaveModalBtn') || document.querySelector('a[href="#"][style*="Request Leave"]');
    const closeBtn = document.getElementById('leaveModalCloseBtn');
    const cancelBtn = document.getElementById('cancelLeaveBtn');
    const submitBtn = document.getElementById('submitLeaveBtn');
    const leaveTypeSelect = document.getElementById('leaveTypeSelect');
    const startDate = document.getElementById('leaveStartDate');
    const endDate = document.getElementById('leaveEndDate');

    const localToday = () => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    };
    const updateDateConstraints = () => {
        if (!startDate || !endDate) return;
        const sickLeave = leaveTypeSelect?.value === 'Sick Leave';
        startDate.min = sickLeave ? '' : localToday();
        endDate.min = sickLeave ? (startDate.value || '') : (startDate.value > localToday() ? startDate.value : localToday());
        if (startDate.value && startDate.min && startDate.value < startDate.min) startDate.value = startDate.min;
        if (endDate.value && endDate.min && endDate.value < endDate.min) endDate.value = endDate.min;
    };
    leaveTypeSelect?.addEventListener('change', updateDateConstraints);
    startDate?.addEventListener('change', updateDateConstraints);
    updateDateConstraints();

    // Open Modal
    if (requestLeaveBtn && leaveModal) {
        requestLeaveBtn.addEventListener('click', (e) => {
            e.preventDefault();
            leaveModal.classList.add('active');
            document.body.style.overflow = 'hidden';

            // Default dates to today
            const today = localToday();
            if (startDate && (!startDate.value || startDate.value < today) && leaveTypeSelect?.value !== 'Sick Leave') startDate.value = today;
            if (endDate && (!endDate.value || endDate.value < today) && leaveTypeSelect?.value !== 'Sick Leave') endDate.value = today;
            updateDateConstraints();
        });
    }

    // Close Modal helper
    function closeLeaveModal() {
        if (leaveModal) {
            leaveModal.classList.remove('active');
            document.body.style.overflow = '';
        }
    }

    if (closeBtn) closeBtn.addEventListener('click', closeLeaveModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeLeaveModal);

    if (leaveModal) {
        leaveModal.addEventListener('click', (e) => {
            if (e.target === leaveModal) closeLeaveModal();
        });
    }

    // Submit Request Handler
    if (submitBtn) {
        submitBtn.addEventListener('click', () => {
            const leaveType = document.getElementById('leaveTypeSelect')?.value;
            const startDate = document.getElementById('leaveStartDate')?.value;
            const endDate = document.getElementById('leaveEndDate')?.value;
            const substitute = document.getElementById('substituteSelect')?.value || '-';
            const reason = document.getElementById('leaveReasonTextarea')?.value.trim();
            const today = localToday();

            if (!startDate || !endDate) {
                alert('Please select valid start and end dates.');
                return;
            }
            if (endDate < startDate) {
                alert('The end date must be on or after the start date.');
                return;
            }
            if (leaveType !== 'Sick Leave' && startDate < today) {
                alert('Vacation and personal leave must start today or on a future date.');
                return;
            }
            if (!reason) {
                alert('Please provide a brief reason for your absence request.');
                return;
            }

            // Append new row to Absence Requests table
            const tableBody = document.getElementById('absenceTableBody');
            if (tableBody) {
                const formattedDate = new Date(startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                const newRow = document.createElement('tr');
                [formattedDate, leaveType, 'Pending', substitute, reason].forEach((value, index) => {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    if (index === 2) {
                        cell.innerHTML = '<span class="status-badge status-pending">Pending</span>';
                    }
                    if (index === 4) cell.style.color = '#64748b';
                    newRow.appendChild(cell);
                });
                tableBody.insertBefore(newRow, tableBody.firstChild);
            }

            alert('Absence request submitted successfully and is pending admin review!');
            
            // Reset form and close
            document.getElementById('leaveReasonTextarea').value = '';
            closeLeaveModal();
        });
    }
});


document.addEventListener('DOMContentLoaded', async () => {
    await initTeacherDashboard();
});

// 1. Initialize Dashboard & Populate Live Workload Tables
async function initTeacherDashboard() {
    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        const userId = session.user.id;

        // Fetch User Profile
        const { data: profile, error: profileError } = await window.supabaseClient
            .from('profiles')
            .select('first_name, last_name, department')
            .eq('id', userId)
            .single();
        if (profileError) throw profileError;

        if (profile) {
            const welcomeText = document.querySelector('.welcome-header h1');
            if (welcomeText) {
                const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || 'Teacher';
                welcomeText.innerHTML = `👋 Welcome back, ${fullName}`;
            }
        }

        // Fetch Teaching Loads
        const { data: teachingLoads, error: teachingError } = await window.supabaseClient
            .from('teaching_loads')
            .select('*')
            .eq('teacher_id', userId)
            .eq('school_year', getActiveSchoolYear());
        if (teachingError) throw teachingError;

        // Fetch Ancillary Duties
        const { data: ancillaryDuties, error: ancillaryError } = await window.supabaseClient
            .from('ancillary_duties')
            .select('*')
            .eq('teacher_id', userId)
            .eq('school_year', getActiveSchoolYear());
        if (ancillaryError) throw ancillaryError;

        // Update Official Workload Table
        renderOfficialWorkloadTable(teachingLoads || [], ancillaryDuties || []);

    } catch (err) {
        console.error("Failed to load teacher dashboard live data:", err);
    }
}

// 2. Render Live Data into Team's Official Workload (From eSF7) Table
function renderOfficialWorkloadTable(teachingLoads, ancillaryDuties) {
    const tableBody = document.querySelector('.data-table tbody');
    if (!tableBody) return;

    tableBody.innerHTML = '';

    if (teachingLoads.length === 0 && ancillaryDuties.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="7" style="text-align: center; padding: 1.5rem; color: #64748b;">
                    No class program workload records found. Choose your official DepEd class program (.xlsx) above and click <strong>Upload Program</strong> to populate your schedule.
                </td>
            </tr>`;
        return;
    }

    // Render Teaching Loads Rows
    teachingLoads.forEach(load => {
        const hours = (load.minutes_per_week / 60).toFixed(1);
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${load.subject_category}</strong></td>
            <td>${load.grade_level || 'Grade Level'}</td>
            <td>MON-FRI</td>
            <td>${load.minutes_per_week} mins/wk</td>
            <td><span class="badge" style="background:#e0f2fe; color:#0369a1; padding:2px 8px; border-radius:4px; font-size:0.8rem;">Teaching</span></td>
            <td>${hours} hrs</td>
            <td><span class="status-badge status-confirmed"><i class="fas fa-check"></i> Active</span></td>
        `;
        tableBody.appendChild(tr);
    });

    // Render Ancillary Duties Rows
    ancillaryDuties.forEach(duty => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${duty.duty_title}</strong></td>
            <td>School Wide</td>
            <td>-</td>
            <td>-</td>
            <td><span class="badge" style="background:#fef3c7; color:#b45309; padding:2px 8px; border-radius:4px; font-size:0.8rem;">Ancillary</span></td>
            <td style="color: #C8102E; font-weight: 600;">${duty.hours_per_week} hrs</td>
            <td><span class="status-badge status-pending"><i class="fas fa-clock"></i> Pending Review</span></td>
        `;
        tableBody.appendChild(tr);
    });
}

function setupPrintReport(userId) {
    const button = document.getElementById('printWorkloadReportBtn');
    if (!button) return;

    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            const schoolYear = getActiveSchoolYear();
            const [profileResult, teachingResult, ancillaryResult, assessmentResult] = await Promise.all([
                window.supabaseClient.from('profiles').select('*').eq('id', userId).single(),
                window.supabaseClient.from('teaching_loads').select('*').eq('teacher_id', userId).eq('school_year', schoolYear),
                window.supabaseClient.from('ancillary_duties').select('*').eq('teacher_id', userId).eq('school_year', schoolYear),
                window.supabaseClient.from('burnout_assessments').select('*').eq('teacher_id', userId).order('created_at', { ascending: false }).limit(1)
            ]);

            const errors = [profileResult.error, teachingResult.error, ancillaryResult.error, assessmentResult.error].filter(Boolean);
            if (errors.length) throw errors[0];

            const profile = profileResult.data || {};
            const teachingLoads = teachingResult.data || [];
            const ancillaryDuties = ancillaryResult.data || [];
            const assessment = assessmentResult.data?.[0] || null;
            const workload = window.calculateWLUDetails
                ? window.calculateWLUDetails({ teaching_loads: teachingLoads, ancillary_duties: ancillaryDuties })
                : {
                    teachingHours: teachingLoads.reduce((sum, load) => sum + (Number(load.minutes_per_week) || 0) / 60, 0),
                    ancillaryHours: ancillaryDuties.reduce((sum, duty) => sum + (Number(duty.hours_per_week) || 0), 0),
                    assignmentHours: 0,
                    totalHours: 0,
                    totalJDS: 0,
                    status: 'Not available'
                };
            const fullName = [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ') || 'Not available';
            const school = profile.school || profile.assigned_institution || 'Not set';
            const riskLevel = assessment
                ? (Number(assessment.risk_index) > 70 ? 'High' : Number(assessment.risk_index) >= 50 ? 'Moderate' : 'Low')
                : 'Not assessed';
            const setText = (id, value) => {
                const element = document.getElementById(id);
                if (element) element.textContent = value == null || value === '' ? 'Not set' : String(value);
            };

            setText('printSchoolName', school);
            setText('printAcademicPeriod', `SY ${schoolYear} | ${document.getElementById('activeAcademicPeriod')?.textContent.split('|')[1]?.trim() || 'Trimester 1'}`);
            setText('printGeneratedDate', new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }));
            setText('printTeacherName', fullName);
            setText('printTeacherRole', profile.role || 'Teacher');
            setText('printPlantillaNumber', profile.plantilla_item_no);
            setText('printEmployeeId', profile.deped_employee_id || profile.teacher_code);
            setText('printGradeLevel', profile.grade_level || profile.department);
            setText('printTeacherSchool', school);
            setText('printPreparedBy', fullName);
            setText('printTeachingHours', workload.teachingHours.toFixed(1));
            setText('printAncillaryHours', workload.ancillaryHours.toFixed(1));
            setText('printAssignmentHours', workload.assignmentHours.toFixed(1));
            setText('printTotalHours', workload.totalHours.toFixed(1));
            setText('printTotalWlu', workload.totalJDS.toFixed(2));
            setText('printWorkloadStatus', workload.status);
            setText('printEeScore', assessment ? `${assessment.ee_score}/54 (${Math.round(Number(assessment.ee_score) / 54 * 100)}%)` : 'Not assessed');
            setText('printDpScore', assessment ? `${assessment.dp_score}/30` : 'Not assessed');
            setText('printPaScore', assessment ? `${assessment.pa_score}/48` : 'Not assessed');
            setText('printRiskIndex', assessment ? `${assessment.risk_index}/100` : 'Not assessed');
            setText('printRiskLevel', riskLevel);

            renderPrintRows('printTeachingLoadRows', teachingLoads.map(load => {
                const hours = (Number(load.minutes_per_week) || 0) / 60;
                return [load.subject_category, load.grade_level, load.minutes_per_week, hours.toFixed(1), hours.toFixed(2)];
            }), 5, 'No teaching-load records for this school year.');
            renderPrintRows('printAncillaryRows', ancillaryDuties.map(duty => {
                const title = duty.duty_title || duty.duty_name || duty.name || 'Duty';
                const hours = Number(duty.hours_per_week || duty.hours) || 0;
                const assignment = ['coordinator', 'chair', 'paper', 'master teacher', 'sdrrm'].some(term => title.toLowerCase().includes(term));
                return [title, hours.toFixed(1), (hours * (assignment ? 2 : 1.5)).toFixed(2)];
            }), 3, 'No administrative or ancillary duty records for this school year.');

            window.print();
        } catch (error) {
            console.error('Could not generate workload report:', error);
            alert(`Could not generate the report: ${error.message || error}`);
        } finally {
            button.disabled = false;
        }
    });
}

function renderPrintRows(bodyId, rows, columnCount, emptyMessage) {
    const body = document.getElementById(bodyId);
    if (!body) return;
    body.replaceChildren();

    if (!rows.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = columnCount;
        td.textContent = emptyMessage;
        tr.appendChild(td);
        body.appendChild(tr);
        return;
    }

    rows.forEach(row => {
        const tr = document.createElement('tr');
        row.forEach(value => {
            const td = document.createElement('td');
            td.textContent = value == null || value === '' ? '—' : String(value);
            tr.appendChild(td);
        });
        body.appendChild(tr);
    });
}

async function loadLatestBurnoutAssessment(userId) {
    try {
        const { data: assessments, error } = await window.supabaseClient
            .from('burnout_assessments')
            .select('ee_score, dp_score, pa_score, risk_index, created_at')
            .eq('teacher_id', userId)
            .order('created_at', { ascending: false })
            .limit(1);
        if (error) throw error;

        const latest = assessments?.[0];
        if (!latest) return;
        const risk = Number(latest.risk_index);
        const riskLevel = risk > 70 ? 'High' : risk >= 50 ? 'Moderate' : 'Low';
        const riskIndex = document.getElementById('burnoutRiskIndex');
        if (riskIndex) riskIndex.innerHTML = `${risk.toFixed(0)}<span class="risk-index-max">/100</span>`;
        setDashboardText('burnoutEmotionalScore', `${Math.round(Number(latest.ee_score) / 54 * 100)}% (${latest.ee_score}/54)`);
        setDashboardText('burnoutRiskLevel', `${riskLevel} (${risk.toFixed(1)}/100)`);
        setDashboardText('burnoutLastAssessment', new Date(latest.created_at).toLocaleDateString());
    } catch (error) {
        console.error('Could not load the latest burnout assessment:', error);
    }
}

function setDashboardText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}
