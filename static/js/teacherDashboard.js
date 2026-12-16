let teacherWellnessChartInstance = null;
let teacherWorkloadChartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
    // Authenticate user
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session) return;
    const userId = session.user.id;

    // Load Workload & Render Visualizations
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
                // Role-based visibility for Admin/Principal switch button
                const adminBtn = document.getElementById('adminSwitchBtn');
                if (adminBtn) {
                    const userRole = (profile.role || '').trim().toLowerCase();
                    if (userRole === 'principal' || userRole === 'admin') {
                        adminBtn.style.display = 'inline-flex';
                        if (userRole === 'admin') {
                            adminBtn.href = '../admin/admindashboard.html';
                            adminBtn.title = 'Return to Admin Console';
                            const label = adminBtn.querySelector('span');
                            if (label) label.textContent = 'Admin Console';
                        } else {
                            adminBtn.href = '../principal/principaldashboard.html';
                            adminBtn.title = 'Return to Principal View';
                            const label = adminBtn.querySelector('span');
                            if (label) label.textContent = 'Return to Principal View';
                        }
                    } else {
                        adminBtn.style.display = 'none';
                    }
                }

                const welcomeHeading = document.getElementById('dashboardWelcomeHeading') || document.querySelector('.welcome-header h1');
                if (welcomeHeading) {
                    const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
                    welcomeHeading.textContent = fullName ? `Welcome back, ${fullName}` : 'Welcome back';
                }
                const adviserEl = document.getElementById('dashAdviserVal');
                if (adviserEl) {
                    const teacherFullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
                    adviserEl.textContent = teacherFullName || 'Teacher';
                }

                const gradesMeta = document.getElementById('gradesAdvisoryMeta');
                if (gradesMeta) {
                    gradesMeta.textContent = profile.advisory_class ? `${profile.advisory_class} (Advisory)` : 'No advisory class set';
                    if (profile.advisory_class) gradesMeta.dataset.section = profile.advisory_class;
                }

                const subtitleEl = document.getElementById('dashboard-user-subtitle');
                if (subtitleEl) {
                    const role = profile.role ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1) : 'Teacher';
                    const advisory = profile.advisory_class ? `Class Adviser (${profile.advisory_class})` : 'No Advisory';
                    const school = profile.school || 'No School Assigned';
                    subtitleEl.textContent = `${role} • ${advisory} • ${school}`;
                }

                const reminderTeacherName = document.getElementById('assessmentModalTeacherName');
                if (reminderTeacherName) {
                    reminderTeacherName.textContent = profile.first_name ? `Teacher ${profile.first_name}` : 'Teacher';
                }
            }

            // Fetch Teaching Loads
            showSchoolYearOf(profile?.class_program);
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

            // Fetch Latest Burnout Assessment
            const { data: assessments } = await window.supabaseClient
                .from('burnout_assessments')
                .select('risk_index, created_at, ee_score, dp_score, pa_score')
                .eq('teacher_id', userId)
                .order('created_at', { ascending: false })
                .limit(1);

            const latestAssessment = assessments && assessments.length > 0 ? assessments[0] : null;
            window.latestBurnoutAssessment = latestAssessment;

            // Update Risk Index & Assessment Date in DOM
            const riskValEl = document.querySelector('.risk-index-value');
            // No assessment yet: "--", not 0 (which would read as no risk).
            if (riskValEl) {
                const riskScore = latestAssessment?.risk_index != null ? latestAssessment.risk_index : '--';
                riskValEl.innerHTML = `${riskScore}<span class="risk-index-max">/100</span>`;
            }

            const lastAssessmentEl = document.getElementById('burnoutLastAssessment');
            if (lastAssessmentEl) {
                lastAssessmentEl.textContent = latestAssessment?.created_at
                    ? new Date(latestAssessment.created_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
                    : 'No assessment taken';
            }

            // Fetch Department Peers for Comparison
            let deptAvg = 0;
            let deptMin = 0;

            if (profile && profile.department) {
                const { data: peers } = await window.supabaseClient
                    .from('profiles')
                    .select(`
                        id,
                        teaching_loads ( minutes_per_week ),
                        ancillary_duties ( hours_per_week )
                    `)
                    .eq('department', profile.department)
                    .eq('role', 'teacher');

                if (peers && peers.length > 0) {
                    const peerTotals = peers.map(p => {
                        const tMins = p.teaching_loads?.reduce((sum, l) => sum + (l.minutes_per_week || 0), 0) || 0;
                        const tHours = tMins / 60;
                        const aHours = p.ancillary_duties?.reduce((sum, d) => sum + parseFloat(d.hours_per_week || 0), 0) || 0;
                        return tHours + aHours;
                    });

                    deptAvg = peerTotals.reduce((a, b) => a + b, 0) / peerTotals.length;
                    deptMin = Math.min(...peerTotals);
                }
            }

            // Compute Totals
            const totalTeachingMinutes = (teachingLoads || []).reduce((sum, load) => sum + (load.minutes_per_week || 0), 0);
            const totalTeachingHours = (totalTeachingMinutes / 60);
            const totalAncillaryHours = (ancillaryDuties || []).reduce((sum, duty) => sum + parseFloat(duty.hours_per_week || 0), 0);
            const totalWorkloadHours = (totalTeachingHours + totalAncillaryHours);
            window.dashboardWorkloadTotals = { teachingHours: totalTeachingHours, ancillaryHours: totalAncillaryHours };
            showTaskBreakdown(totalTeachingHours, totalAncillaryHours);
            const workloadHours = document.getElementById('burnoutWorkloadHours');
            if (workloadHours) workloadHours.textContent = `${totalWorkloadHours.toFixed(1)} hrs/week (Teaching ${totalTeachingHours.toFixed(1)} + Ancillary ${totalAncillaryHours.toFixed(1)})`;

            // Render Chart.js Analytics
            renderTeacherCharts(totalWorkloadHours, totalTeachingHours, totalAncillaryHours, latestAssessment, deptAvg, deptMin);

        } catch (err) {
            console.error("Failed to load teacher workload:", err);
            renderTeacherCharts(0, 0, 0);
        }
    }

    await loadWorkload();
    await loadClassProgramStatus();
    setupClassProgramUpload(userId);
    setupReopenRequest();
    loadClassProgramHistory(userId);
    loadLatestBurnoutAssessment(userId);
    setupPrintReport(userId);
    // Learner grades: static/js/learnerGrades.js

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
                const cached = localStorage.getItem(`kandili_extracted_class_program_${session.user.id}`);
;
                if (cached) {
                    await applyExtractedProgramToDashboard(JSON.parse(cached));
                }
            }
        } else {
            const cached = null;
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
        if (window.classProgramStatus?.locked) {
            await window.showMessage(lockedMessage(window.classProgramStatus));
            return;
        }
        if (!fileInput.files || fileInput.files.length === 0) {
            await window.showMessage("Please choose a class program file first.");
            resetButtonState();
            return;
        }

        const selectedFile = fileInput.files[0];
        const kind = window.classProgramFileKind(selectedFile);
        if (!kind) {
            await window.showMessage(window.classProgramUnsupportedMessage(selectedFile));
            resetButtonState();
            return;
        }

        uploadBtn.disabled = true;
        uploadBtn.innerHTML = kind === 'photo'
            ? `<i class="fas fa-spinner fa-spin"></i> Reading photo...`
            : `<i class="fas fa-spinner fa-spin"></i> Reading file...`;

        try {
            const grid = await window.readClassProgramFile(selectedFile, (percent) => {
                uploadBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Reading photo... ${percent}%`;
            });
            // Their name in the file decides which subjects start ticked.
            const { data: owner } = await window.supabaseClient.from('profiles').select('first_name, last_name').eq('id', userId).maybeSingle();
            const draft = window.extractClassProgram(grid, owner ? { first: owner.first_name, last: owner.last_name } : null);
            const termStatus = window.classProgramStatus?.term ? window.classProgramStatus : null;
            const defaultSchoolYear = termStatus?.school_year || getActiveSchoolYear();

            let currentDuties = [];
            if (!draft.ancillaryDuties) {
                const { data, error } = await window.supabaseClient
                    .from('ancillary_duties')
                    .select('duty_title, hours_per_week')
                    .eq('teacher_id', userId)
                    .eq('school_year', draft.schoolYear || defaultSchoolYear);
                if (error) throw error;
                currentDuties = data || [];
            }

            uploadBtn.innerHTML = `<i class="fas fa-eye"></i> Reviewing...`;
            const reviewed = await window.openClassProgramReview(draft, {
                fileName: selectedFile.name,
                quality: grid.quality,
                currentDuties,
                defaultSchoolYear,
                term: termStatus,
                taughtSubjects: window.currentExtractedProgram?.taughtSubjects ?? null
            });
            if (!reviewed) {
                resetButtonState();
                return;
            }

            uploadBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Saving...`;
            const result = await saveClassProgram(selectedFile, userId, reviewed);

            uploadBtn.innerHTML = `<i class="fas fa-check-circle"></i> Uploaded!`;
            uploadBtn.style.background = '#059669';
            uploadBtn.style.color = '#ffffff';

            fileDisplay.textContent = `Uploaded: ${selectedFile.name}`;
            fileDisplay.style.color = '#059669';
            fileDisplay.style.fontWeight = '600';

            const archiveNotice = result.storageWarning
                ? `\nThe class program was saved, but the file could not be archived: ${result.storageWarning}`
                : '';
            const historyNotice = result.snapshotSaved ? '\nYour previous version was saved under Previous uploads.' : '';
            await window.showMessage(`Class program saved for SY ${reviewed.schoolYear}: ${result.teachingCount} teaching loads and ${result.ancillaryCount} ancillary duties.${historyNotice}${archiveNotice}`);
            setTimeout(() => window.location.reload(), 900);

        } catch (err) {
            console.error("Upload error:", err);
            resetButtonState();
            await window.showMessage(`Could not upload "${selectedFile.name}": ${err.message || err}`);
        }
    });
}

// Previous uploads: versions saved before a class program was replaced.
// Only the signed-in teacher can read their own rows (enforced in Supabase).
async function loadClassProgramHistory(userId) {
    const tableBody = document.getElementById('classProgramHistoryRows');
    const countEl = document.getElementById('classProgramHistoryCount');
    if (!tableBody) return;

    const showMessage = (text) => {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.className = 'history-empty';
        td.textContent = text;
        tr.appendChild(td);
        tableBody.replaceChildren(tr);
    };

    const { data: rows, error } = await window.supabaseClient
        .from('class_program_history')
        .select('*')
        .eq('teacher_id', userId)
        .order('saved_at', { ascending: false })
        .limit(20);

    if (error) {
        console.error('Could not load class program history:', error);
        showMessage('Previous uploads are unavailable right now.');
        return;
    }
    if (countEl) countEl.textContent = rows.length ? `(${rows.length})` : '';
    if (!rows.length) {
        showMessage('No previous uploads yet. When you upload a new class program, the current one is saved here.');
        return;
    }

    const formatDate = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    tableBody.replaceChildren();

    for (const row of rows) {
        const teachingCount = row.teaching_loads?.length || 0;
        const dutyCount = row.ancillary_duties?.length || 0;
        const tr = document.createElement('tr');

        const savedCell = document.createElement('td');
        savedCell.textContent = formatDate(row.saved_at);
        if (row.reason === 'restore') {
            const tag = document.createElement('span');
            tag.className = 'history-tag';
            tag.textContent = 'before restore';
            savedCell.append(' ', tag);
        }

        const yearCell = document.createElement('td');
        yearCell.textContent = row.school_year;

        const termCell = document.createElement('td');
        termCell.textContent = row.term ? `Trimester ${row.term}` : '—';

        const contentsCell = document.createElement('td');
        contentsCell.textContent = `${teachingCount} teaching load${teachingCount === 1 ? '' : 's'} · ${dutyCount} dut${dutyCount === 1 ? 'y' : 'ies'}`;

        const actionsCell = document.createElement('td');
        actionsCell.className = 'history-actions';

        if (row.source_file_path) {
            const { data: signed } = await window.supabaseClient.storage
                .from('esf7-files')
                .createSignedUrl(row.source_file_path, 300, { download: true });
            if (signed?.signedUrl) {
                const link = document.createElement('a');
                link.className = 'btn-outline btn-small';
                link.href = signed.signedUrl;
                link.innerHTML = '<i class="fas fa-download"></i> Original file';
                actionsCell.appendChild(link);
            }
        }

        const printBtn = document.createElement('button');
        printBtn.type = 'button';
        printBtn.className = 'btn-outline btn-small';
        printBtn.innerHTML = '<i class="fas fa-print"></i> Print';
        printBtn.addEventListener('click', async () => {
            printBtn.disabled = true;
            try {
                await printWorkloadReport(userId, {
                    teachingLoads: row.teaching_loads || [],
                    ancillaryDuties: row.ancillary_duties || [],
                    schoolYear: row.school_year,
                    term: row.term,
                    versionNote: `Archived ${row.term ? `Trimester ${row.term} ` : ''}class program, saved on ${formatDate(row.saved_at)}. Burnout scores are from the latest assessment.`
                });
            } catch (err) {
                console.error('Could not print saved class program:', err);
                await window.showMessage(`Could not print this version: ${err.message || err}`);
            } finally {
                printBtn.disabled = false;
            }
        });

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'btn-primary btn-small';
        restoreBtn.innerHTML = '<i class="fas fa-rotate-left"></i> Restore';
        restoreBtn.addEventListener('click', async () => {
            if (window.classProgramStatus?.locked) {
                await window.showMessage(lockedMessage(window.classProgramStatus));
                return;
            }
            if (!await window.askConfirm(`Restore the class program saved on ${formatDate(row.saved_at)} for SY ${row.school_year}? Your current version will be saved under Previous uploads first.`)) {
                return;
            }
            restoreBtn.disabled = true;
            try {
                await window.restoreClassProgram(row);
                await window.showMessage('Class program restored. Your previous version was saved under Previous uploads.');
                window.location.reload();
            } catch (err) {
                console.error('Could not restore class program:', err);
                await window.showMessage(`Could not restore this version: ${err.message || err}`);
                restoreBtn.disabled = false;
            }
        });

        actionsCell.append(printBtn, restoreBtn);
        tr.append(savedCell, yearCell, termCell, contentsCell, actionsCell);
        tableBody.appendChild(tr);
    }
}

// The dashboard shows one school year: the saved class program's, or the
// current one (a school year starts in June).
function getActiveSchoolYear() {
    const shown = document.getElementById('dashSYVal')?.textContent.trim() || '';
    return /\d{4}\s*-\s*\d{4}/.test(shown) ? shown : window.currentSchoolYear();
}

// Workload queries run before the timetable is drawn, so show the saved
// program's school year first.
function showSchoolYearOf(classProgram) {
    const syEl = document.getElementById('dashSYVal');
    if (syEl && classProgram?.schoolYear) syEl.textContent = classProgram.schoolYear;
    showActivePeriod();
}

// Weekly Task Breakdown: hours, and bars sized by each part's share of the
// total (both empty when nothing is logged).
function showTaskBreakdown(coreHours, ancillaryHours) {
    const core = Number(coreHours) || 0;
    const ancillary = Number(ancillaryHours) || 0;
    const total = core + ancillary;
    const formatHours = (hours) => `${Math.round(hours * 10) / 10} hrs`;
    setDashboardText('dashCoreHoursVal', formatHours(core));
    setDashboardText('dashAncillaryHoursVal', formatHours(ancillary));
    setDashboardText('dashTotalLoggedHoursVal', formatHours(total));
    [['dashCoreBar', core], ['dashAncillaryBar', ancillary]].forEach(([id, hours]) => {
        const bar = document.getElementById(id);
        if (bar) bar.style.width = total > 0 ? `${(hours / total) * 100}%` : '0%';
    });
}

// The "SY ..." badge on the class program upload card.
function showActivePeriod() {
    const badge = document.getElementById('activeAcademicPeriod');
    const status = window.classProgramStatus;
    if (badge) {
        badge.textContent = status?.term
            ? `SY ${status.school_year} · Trimester ${status.term}`
            : `SY ${getActiveSchoolYear()}`;
    }
}

// ---------- Trimester upload lock (supabase/school_terms.sql) ----------
// The first upload of a trimester can be changed for 7 days, then it is locked
// until the next trimester unless the principal reopens it.

const formatShortDate = (value) => new Date(String(value).length === 10 ? `${value}T00:00:00` : value)
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const formatDateTime = (value) => new Date(value)
    .toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function lockedMessage(status) {
    const until = status.next_term_starts
        ? `until the next trimester starts on ${formatShortDate(status.next_term_starts)}`
        : 'for the rest of this trimester';
    return `Your Trimester ${status.term} class program is locked ${until}. To fix a mistake, ask your principal to reopen it.`;
}

async function loadClassProgramStatus() {
    const { data, error } = await window.supabaseClient.rpc('my_class_program_status');
    // Before supabase/school_terms.sql is run, uploads work without a lock.
    if (error) console.warn('Trimester upload status unavailable:', error.message);
    window.classProgramStatus = error ? null : data;
    renderUploadStatus(window.classProgramStatus);
    showActivePeriod();
}

function renderUploadStatus(status) {
    const box = document.getElementById('uploadTermStatus');
    if (!box) return;
    const text = document.getElementById('uploadTermText');
    const askBtn = document.getElementById('askReopenBtn');
    const uploadBtn = document.getElementById('uploadProgramBtn');
    const fileInput = document.getElementById('classProgramFile');
    const locked = Boolean(status?.locked);

    box.hidden = !status?.term;
    box.classList.toggle('is-locked', locked);
    if (uploadBtn) uploadBtn.disabled = locked;
    if (fileInput) {
        fileInput.disabled = locked;
        fileInput.closest('label')?.classList.toggle('is-disabled', locked);
    }
    askBtn.hidden = !locked || status.reopen_pending;
    if (!status?.term) return;

    const period = `Trimester ${status.term} (${formatShortDate(status.starts_on)} to ${formatShortDate(status.ends_on)})`;
    startUploadCountdown(!locked && status.first_uploaded_at ? status : null);
    if (locked) {
        text.textContent = `${lockedMessage(status)}${status.reopen_pending ? ' Your request to reopen it is waiting for your principal.' : ''}`;
    } else if (status.first_uploaded_at) {
        text.textContent = `You can change your ${period} class program until ${formatDateTime(status.editable_until)}. After that it is locked until the next trimester, and changes need your principal's approval.`;
    } else {
        text.textContent = `${period}: after your first upload you have 7 days to correct it. Then it is locked until the next trimester.`;
    }
}

// Time left to change the upload, updated every 30 seconds. When it runs out
// the status is checked again, which locks the upload controls.
let uploadCountdownTimer = null;

function formatTimeLeft(ms) {
    const minutes = Math.max(0, Math.ceil(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    const part = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    if (days) return hours ? `${part(days, 'day')}, ${part(hours, 'hour')}` : part(days, 'day');
    if (hours) return mins ? `${part(hours, 'hour')}, ${part(mins, 'minute')}` : part(hours, 'hour');
    return part(mins, 'minute');
}

function startUploadCountdown(status) {
    clearInterval(uploadCountdownTimer);
    const box = document.getElementById('uploadCountdown');
    if (!box) return;
    box.hidden = !status;
    if (!status) return;

    const end = new Date(status.editable_until).getTime();
    // Reopened by the principal: the window runs from their approval, 7 days
    // before the end. Otherwise it runs from the first upload.
    const span = 7 * 24 * 60 * 60 * 1000;
    const start = Math.max(new Date(status.first_uploaded_at).getTime(), end - span);
    const reopened = end - new Date(status.first_uploaded_at).getTime() > span + 60000;

    const tick = () => {
        const left = end - Date.now();
        if (left <= 0) {
            clearInterval(uploadCountdownTimer);
            loadClassProgramStatus();
            return;
        }
        document.getElementById('uploadCountdownValue').textContent = `${formatTimeLeft(left)} left`;
        document.getElementById('uploadCountdownLabel').textContent = reopened
            ? 'to make changes (reopened by your principal)'
            : 'to make changes before it locks';
        document.getElementById('uploadCountdownFill').style.width = `${Math.max(0, Math.min(100, (left / (end - start)) * 100))}%`;
        box.classList.toggle('is-urgent', left < 24 * 60 * 60 * 1000);
    };
    tick();
    uploadCountdownTimer = setInterval(tick, 30000);
}

function setupReopenRequest() {
    const askBtn = document.getElementById('askReopenBtn');
    const form = document.getElementById('reopenForm');
    if (!askBtn || !form) return;
    const reason = document.getElementById('reopenReason');
    const sendBtn = document.getElementById('reopenSendBtn');

    askBtn.addEventListener('click', () => {
        form.hidden = false;
        askBtn.hidden = true;
        reason.focus();
    });
    document.getElementById('reopenCancelBtn').addEventListener('click', () => {
        form.hidden = true;
        askBtn.hidden = false;
    });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!reason.value.trim()) {
            reason.focus();
            return;
        }
        sendBtn.disabled = true;
        // The database fills in the trimester and checks that it is locked.
        const { error } = await window.supabaseClient.from('teacher_requests').insert({ kind: 'reupload', reason: reason.value.trim() });
        sendBtn.disabled = false;
        if (error) {
            await window.showMessage(`Your request could not be sent: ${error.message}`);
            return;
        }
        form.hidden = true;
        reason.value = '';
        await window.showMessage('Your request was sent to your principal. You will get a notification when they answer, and you can follow it under My Requests.');
        await loadClassProgramStatus();
        window.reloadMyRequests?.();
    });
}

async function applyExtractedProgramToDashboard(data) {
    if (!data) return;
    window.currentExtractedProgram = data;

    const secEl = document.getElementById('dashSectionVal');
    const roomEl = document.getElementById('dashRoomVal');
    const syEl = document.getElementById('dashSYVal');

    if (secEl) secEl.textContent = data.section || 'Not set';
    if (roomEl) roomEl.textContent = data.room || 'Not set';
    if (syEl && data.schoolYear) syEl.textContent = data.schoolYear;
    showActivePeriod();

    // Weekly Task Breakdown: the saved workload rows, or the timetable itself
    // when there are none yet.
    const totals = window.dashboardWorkloadTotals || { teachingHours: 0, ancillaryHours: 0 };
    const timetableMinutes = window.deriveTeachingLoads(data.scheduleMatrix, '', data.taughtSubjects)
        .reduce((sum, load) => sum + load.minutes_per_week, 0);
    showTaskBreakdown(totals.teachingHours || timetableMinutes / 60, totals.ancillaryHours);

    // Update Schedule Preview Header Badge
    const schedMetaEl = document.getElementById('dashboard-schedule-meta');
    if (schedMetaEl && (data.section || data.room)) {
        schedMetaEl.textContent = [data.section, data.room, 'Self-Contained Advisory'].filter(Boolean).join(' | ');
    }

    // Render Schedule Matrix Preview
    const timetableBody = document.getElementById('dashboard-timetable-body');
    if (timetableBody) {
        if (data.scheduleMatrix && data.scheduleMatrix.length > 0) {
            timetableBody.innerHTML = '';
            const teaches = window.taughtSubjectFilter(data);
            const dayCell = (value) => (window.isTeachingSubject(value) && !teaches(value)
                ? `<td class="not-taught-cell" title="Taught by another teacher">${escapeHtml(value)}</td>`
                : `<td>${escapeHtml(value)}</td>`);
            data.scheduleMatrix.forEach(row => {
                const tr = document.createElement('tr');
                const isRecess = (row.mon || '').toLowerCase().includes('recess');
                if (isRecess) {
                    tr.className = 'homeroom-row';
                }
                tr.innerHTML = `
                    <td class="time-col"><strong>${escapeHtml(row.time)}</strong></td>
                    ${['mon', 'tue', 'wed', 'thu', 'fri'].map((day) => dayCell(row[day])).join('')}
                `;
                timetableBody.appendChild(tr);
            });
        } else {
            timetableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748b; padding:2rem;">Upload your class program to generate your schedule.</td></tr>';
        }
    }

    renderWorkloadFromClassProgram(data);

    // Compute and render Workload Strain Index (WSI)
    const wsiResult = calculateWSI(data);
    updateWSIUI(wsiResult);
    if (wsiResult) {
        updateWorkloadComparisonChart(wsiResult.weeklyWSI);
    }

    const totEl = document.getElementById('dashTotalDemographics');
    const boysEl = document.getElementById('dashBoysCount');
    const girlsEl = document.getElementById('dashGirlsCount');
    const bPctEl = document.getElementById('dashBoysPercent');
    const gPctEl = document.getElementById('dashGirlsPercent');
    const bBar = document.getElementById('dashBoysBar');
    const gBar = document.getElementById('dashGirlsBar');

    const male = data.male || 0;
    const female = data.female || 0;
    const total = male + female;
    const boysPct = total ? Math.round((male / total) * 100) : 0;
    const girlsPct = total ? 100 - boysPct : 0;

    if (totEl) totEl.textContent = total;
    if (boysEl) boysEl.textContent = male;
    if (girlsEl) girlsEl.textContent = female;
    if (bPctEl) bPctEl.textContent = `${boysPct}%`;
    if (gPctEl) gPctEl.textContent = `${girlsPct}%`;
    if (bBar) bBar.style.width = `${boysPct}%`;
    if (gBar) gBar.style.width = `${girlsPct}%`;

    const subjectCount = window.deriveTeachingLoads(data.scheduleMatrix, '', data.taughtSubjects).length;

    const coreTitleEl = document.getElementById('dashCoreSubjectsTitle');
    const subjQuickStatEl = document.getElementById('dashSubjectsCount');

    if (coreTitleEl) {
        coreTitleEl.innerHTML = `<i class="fas fa-chalkboard" style="color: #3b82f6; margin-right: 5px;"></i> Core Teaching (${subjectCount} ${subjectCount === 1 ? 'Subject' : 'Subjects'})`;
    }
    if (subjQuickStatEl) {
        subjQuickStatEl.textContent = subjectCount;
    }
}

/**
 * Aggregates subjects from the Class Program scheduleMatrix and renders
 * the rows into the "Official Workload (From Class Program)" table.
 */
function renderWorkloadFromClassProgram(data) {
    const tableBody = document.querySelector('#official-workload-section .data-table tbody');
    const metaEl = document.querySelector('#official-workload-section .card-title-meta');
    if (!tableBody) return;

    const emptyStateHtml = `
        <tr>
            <td colspan="7" style="text-align: center; padding: 1.5rem; color: #64748b;">
                No workload records found. Choose your class program (spreadsheet or clear photo) above and click <strong>Upload Program</strong> to populate your schedule.
            </td>
        </tr>`;

    if (!data || !data.scheduleMatrix || !Array.isArray(data.scheduleMatrix) || data.scheduleMatrix.length === 0) {
        tableBody.innerHTML = emptyStateHtml;
        if (metaEl) metaEl.textContent = '';
        return;
    }

    const section = data.section || '-';
    const dayColumns = [
        { key: 'mon', label: 'MON' },
        { key: 'tue', label: 'TUE' },
        { key: 'wed', label: 'WED' },
        { key: 'thu', label: 'THU' },
        { key: 'fri', label: 'FRI' }
    ];

    const isNonTeaching = (name) => {
        if (!name || typeof name !== 'string') return true;
        const lower = name.trim().toLowerCase();
        if (!lower) return true;
        return window.NON_TEACHING_KEYWORDS.some(keyword => lower.includes(keyword));
    };

    const subjectsMap = {};
    let grandTotalMinutes = 0;
    const teaches = window.taughtSubjectFilter(data);

    data.scheduleMatrix.forEach(row => {
        const rowMin = window.scheduleRowMinutes(row);
        const rowTime = row.time || '';

        dayColumns.forEach(day => {
            const rawSubj = (row[day.key] || '').trim();
            if (isNonTeaching(rawSubj) || !teaches(rawSubj)) return;

            const normKey = rawSubj.toLowerCase();
            if (!subjectsMap[normKey]) {
                subjectsMap[normKey] = {
                    name: rawSubj,
                    days: new Set(),
                    totalMinutes: 0,
                    time: rowTime
                };
            }

            subjectsMap[normKey].days.add(day.label);
            subjectsMap[normKey].totalMinutes += rowMin;
            grandTotalMinutes += rowMin;
            if (!subjectsMap[normKey].time && rowTime) {
                subjectsMap[normKey].time = rowTime;
            }
        });
    });

    const subjectKeys = Object.keys(subjectsMap);
    if (subjectKeys.length === 0) {
        tableBody.innerHTML = emptyStateHtml;
        if (metaEl) metaEl.textContent = '';
        return;
    }

    const allDays = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
    const generatedRows = subjectKeys.map(key => {
        const item = subjectsMap[key];
        const daysList = allDays.filter(d => item.days.has(d));
        const daysStr = daysList.length === 5 ? 'MON-FRI' : daysList.join(', ');
        const hoursStr = `${(item.totalMinutes / 60).toFixed(1)} hrs`;

        return `
            <tr>
                <td><strong>${escapeHtml(item.name)}</strong></td>
                <td>${escapeHtml(section)}</td>
                <td>${daysStr}</td>
                <td>${escapeHtml(item.time || '-')}</td>
                <td><span class="badge" style="background:#e0f2fe; color:#0369a1; padding:2px 8px; border-radius:4px; font-size:0.8rem;">Teaching</span></td>
                <td>${hoursStr}</td>
                <td><span class="status-badge status-confirmed"><i class="fas fa-check"></i> Assigned</span></td>
            </tr>
        `;
    }).join('');

    tableBody.innerHTML = generatedRows;

    const totalHours = (grandTotalMinutes / 60).toFixed(1);
    if (metaEl) {
        metaEl.textContent = `Total: ${totalHours} hrs/week`;
    }
}

/**
 * 3 & 4. Update Workload Status & Trends + Targeted Recommendations UI
 */
function updateWSIUI(wsi) {
    const statusCard = document.querySelector('.intel-grid .intel-card:not(.reco-card)');
    const recoCard = document.querySelector('.intel-card.reco-card');

    if (!wsi) return;

    const roundedWsi = Math.round(wsi.weeklyWSI);
    const fillWidth = Math.min(100, Math.max(0, roundedWsi));

    let riskBadgeStyle = 'background:#ecfdf5; color:#059669; border:1px solid #a7f3d0;';
    let riskFillColor = '#10b981';
    let riskIcon = 'fa-check-circle';

    if (wsi.riskLevel === 'Critical Risk') {
        riskBadgeStyle = 'background:#fee2e2; color:#991b1b; border:1px solid #f87171;';
        riskFillColor = '#991b1b';
        riskIcon = 'fa-circle-radiation';
    } else if (wsi.riskLevel === 'High Risk') {
        riskBadgeStyle = 'background:#fef2f2; color:#b91c1c; border:1px solid #fecaca;';
        riskFillColor = '#dc2626';
        riskIcon = 'fa-exclamation-triangle';
    } else if (wsi.riskLevel === 'Moderate Risk') {
        riskBadgeStyle = 'background:#fffbeb; color:#b45309; border:1px solid #fde68a;';
        riskFillColor = '#f59e0b';
        riskIcon = 'fa-exclamation-circle';
    }

    // Contributors List
    const contributors = [];
    if (wsi.afterHoursMins > 120) {
        contributors.push(`<div><i class="fas fa-exclamation-circle" style="color:#ea580c; margin-right:6px;"></i> After-hours duties exceed 2 hours</div>`);
    }
    if (wsi.overloadHours > 0) {
        contributors.push(`<div><i class="fas fa-exclamation-circle" style="color:#ea580c; margin-right:6px;"></i> Teaching load exceeds 6 hours/day</div>`);
    }
    if (contributors.length === 0) {
        contributors.push(`<div><i class="fas fa-check-circle" style="color:#10b981; margin-right:6px;"></i> Load is within policy limits.</div>`);
    }

    if (statusCard) {
        const scoreMain = statusCard.querySelector('.risk-score-main');
        const statusBadge = statusCard.querySelector('.risk-status-badge');
        const barFill = statusCard.querySelector('.risk-bar-fill');
        const contribList = statusCard.querySelector('.contributors-list');

        if (scoreMain && statusBadge && barFill && contribList) {
            scoreMain.textContent = `Risk Score: ${roundedWsi}`;
            statusBadge.setAttribute('style', `padding: 4px 10px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; display: inline-flex; align-items: center; gap: 5px; ${riskBadgeStyle}`);
            statusBadge.innerHTML = `<i class="fas ${riskIcon}"></i> ${wsi.riskLevel}`;
            barFill.style.width = `${fillWidth}%`;
            barFill.style.backgroundColor = riskFillColor;
            contribList.innerHTML = contributors.join('');
        } else {
            statusCard.innerHTML = `
                <h4><i class="fas fa-crosshairs"></i> Workload Status &amp; Trends</h4>
                <div class="risk-indicator-box" style="margin: 1rem 0;">
                    <div class="risk-indicator-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                        <span class="risk-score-main" style="font-size: 1.15rem; font-weight: 800; color: #0f172a;">Risk Score: ${roundedWsi}</span>
                        <span class="risk-status-badge" style="padding: 4px 10px; border-radius: 999px; font-size: 0.82rem; font-weight: 700; display: inline-flex; align-items: center; gap: 5px; ${riskBadgeStyle}">
                            <i class="fas ${riskIcon}"></i> ${wsi.riskLevel}
                        </span>
                    </div>
                    <div class="risk-bar-bg" style="width: 100%; height: 10px; background: #e2e8f0; border-radius: 999px; overflow: hidden;">
                        <div class="risk-bar-fill" style="width: ${fillWidth}%; height: 100%; background-color: ${riskFillColor}; border-radius: 999px; transition: width 0.4s ease;"></div>
                    </div>
                </div>
                <div>
                    <h5 class="contributors-title" style="margin: 0.75rem 0 0.5rem 0; font-size: 0.9rem; font-weight: 700; color: #334155;">Risk Contributors:</h5>
                    <div class="contributors-list" style="font-size: 0.85rem; color: #475569; display: flex; flex-direction: column; gap: 6px;">
                        ${contributors.join('')}
                    </div>
                </div>
            `;
        }
    }

    // Recommendations List
    const recommendations = [];
    if (wsi.weeklyWSI > 80) {
        recommendations.push(`
            <div class="reco-item" style="display: flex; gap: 10px; align-items: flex-start; margin-bottom: 0.75rem;">
                <i class="fas fa-triangle-exclamation" style="color: #dc2626; font-size: 1.1rem; margin-top: 2px;"></i>
                <div><strong>URGENT:</strong> Reduce after-school duties and teaching overload immediately to prevent burnout.</div>
            </div>
        `);
    }
    if (wsi.afterHoursMins > 120) {
        recommendations.push(`
            <div class="reco-item" style="display: flex; gap: 10px; align-items: flex-start; margin-bottom: 0.75rem;">
                <i class="fas fa-star" style="color: #ea580c; font-size: 1.1rem; margin-top: 2px;"></i>
                <div><strong>HIGH PRIORITY:</strong> Transfer after-hours duties to a peer.</div>
            </div>
        `);
    }
    if (wsi.overloadHours > 0) {
        recommendations.push(`
            <div class="reco-item" style="display: flex; gap: 10px; align-items: flex-start; margin-bottom: 0.75rem;">
                <i class="fas fa-clock" style="color: #d97706; font-size: 1.1rem; margin-top: 2px;"></i>
                <div>Reduce direct teaching time to stay within the 6-hour Magna Carta limit.</div>
            </div>
        `);
    }
    if (recommendations.length === 0) {
        recommendations.push(`
            <div class="reco-item" style="display: flex; gap: 10px; align-items: flex-start; margin-bottom: 0.75rem;">
                <i class="fas fa-check-circle" style="color: #10b981; font-size: 1.1rem; margin-top: 2px;"></i>
                <div>Schedule is balanced and compliant with DepEd workload standards.</div>
            </div>
        `);
    }

    if (recoCard) {
        const emptyP = recoCard.querySelector('p');
        if (emptyP) emptyP.remove();

        let listEl = recoCard.querySelector('.reco-list');
        const actionRow = recoCard.querySelector('.action-row');
        if (!listEl) {
            listEl = document.createElement('div');
            listEl.className = 'reco-list';
            listEl.style.margin = '1rem 0';
            if (actionRow) recoCard.insertBefore(listEl, actionRow);
            else recoCard.appendChild(listEl);
        }
        listEl.innerHTML = recommendations.join('');
    }
}

/**
 * 5. Update the "Workload Comparison" Chart with WSI Data
 */
function updateWorkloadComparisonChart(weeklyWSI) {
    let workloadCanvas = document.getElementById('teacherWorkloadChart');
    const container = document.getElementById('teacherWorkloadChartContainer')
        || workloadCanvas?.parentElement
        || document.querySelectorAll('.charts-row .chart-canvas-container')[1]
        || document.querySelector('.chart-canvas-container:has(#teacherWorkloadChart)');

    if (teacherWorkloadChartInstance) {
        teacherWorkloadChartInstance.destroy();
        teacherWorkloadChartInstance = null;
    }

    const numWsi = Number(weeklyWSI);
    const hasClassProgram = !!(window.currentExtractedProgram && (window.currentExtractedProgram.scheduleMatrix?.length > 0 || window.currentExtractedProgram.totalLogged > 0));

    if (!hasClassProgram || isNaN(numWsi) || numWsi <= 0) {
        if (container) {
            container.innerHTML = '<div style="display:flex; align-items:center; justify-content:center; height:100%; min-height:220px; color:#64748b; font-size:0.9rem; font-weight:500; text-align:center; padding: 0 1rem;">Upload your Class Program to generate your Workload Strain Index (WSI).</div>';
        }
        return;
    }

    if (!workloadCanvas && container) {
        container.innerHTML = '<canvas id="teacherWorkloadChart"></canvas>';
        workloadCanvas = document.getElementById('teacherWorkloadChart');
    }
    if (!workloadCanvas) return;

    const currentWsi = Number(numWsi.toFixed(1));
    let userColor = '#10b981'; // Low Risk
    if (currentWsi > 80) userColor = '#991b1b'; // Critical Risk
    else if (currentWsi >= 61) userColor = '#dc2626'; // High Risk
    else if (currentWsi >= 41) userColor = '#f59e0b'; // Moderate Risk

    teacherWorkloadChartInstance = new Chart(workloadCanvas.getContext('2d'), {
        type: 'bar',
        data: {
            labels: ['Your WSI', 'Low Risk Limit (40)', 'Critical Limit (80)'],
            datasets: [{
                label: 'Weekly WSI',
                data: [currentWsi, 40, 80],
                backgroundColor: [userColor, '#10b981', '#ef4444'],
                borderRadius: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${ctx.raw} WSI` } }
            },
            scales: {
                y: {
                    min: 0,
                    max: Math.max(100, Math.ceil(currentWsi / 10) * 10),
                    title: { display: true, text: 'Weekly WSI' },
                    ticks: { stepSize: 20 }
                },
                x: { grid: { display: false } }
            }
        }
    });
}

function renderTeacherCharts(userTotal, teachingHrs, ancillaryHrs, latestAssessment = null, deptAvg = 0, deptMin = 0) {
    Chart.defaults.font.family = "'Inter', sans-serif";
    Chart.defaults.color = '#64748b';

    // Calculate real percentages (fallback to 0 if no assessment)
    let eePct = 0, dpPct = 0, paPct = 0;
    if (latestAssessment) {
        eePct = Math.round((latestAssessment.ee_score / 54) * 100);
        dpPct = Math.round((latestAssessment.dp_score / 30) * 100);
        paPct = Math.round((latestAssessment.pa_score / 48) * 100);
    }

    // Wellness Baseline Chart (Bar / Radar)
    const wellnessCanvas = document.getElementById('teacherWellnessChart');
    if (wellnessCanvas) {
        if (teacherWellnessChartInstance) teacherWellnessChartInstance.destroy();

        teacherWellnessChartInstance = new Chart(wellnessCanvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels: ['Emotional Exhaustion', 'Depersonalization', 'Personal Accomplishment'],
                datasets: [{
                    label: 'Score (%)',
                    data: [eePct, dpPct, paPct],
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

    // Workload Comparison Chart (WSI Scale)
    if (!teacherWorkloadChartInstance) {
        const prog = window.currentExtractedProgram;
        const wsi = (prog && typeof calculateWSI === 'function') ? calculateWSI(prog) : null;
        if (wsi && wsi.weeklyWSI) {
            updateWorkloadComparisonChart(wsi.weeklyWSI);
        } else {
            updateWorkloadComparisonChart(0);
        }
    }
}

// PULSE CHECK-IN & SNOOZE REMINDER SYSTEM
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
        remindLaterBtn.addEventListener('click', async () => {
            const minutes = parseInt(pulseRemindSelect?.value || '60', 10);
            const { data: { session } } = await window.supabaseClient.auth.getSession();
            if (session) localStorage.setItem(`kandili_pulse_next_reminder_${session.user.id}`, String(Date.now() + minutes * 60 * 1000));
            closeWellnessModal();
            waitForPulseReminder();

            const hours = minutes / 60;
            const timeText = minutes >= 60 ? `${hours} hour${hours === 1 ? '' : 's'}` : `${minutes} minutes`;
            await window.showMessage(`The check-in will open again in ${timeText}, or the next time you open your dashboard after that.`);
        });
    }

    // Opens the check-in once the chosen time has passed.
    let pulseReminderTimer = null;
    async function waitForPulseReminder() {
        clearTimeout(pulseReminderTimer);
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;
        const key = `kandili_pulse_next_reminder_${session.user.id}`;
        const dueAt = Number(localStorage.getItem(key));
        if (!dueAt) return;
        pulseReminderTimer = setTimeout(() => {
            localStorage.removeItem(key);
            openWellnessModal();
        }, Math.max(0, dueAt - Date.now()));
    }
    waitForPulseReminder();

    // Submit Quick Pulse Check-in
    if (submitWellnessBtn) {
        submitWellnessBtn.addEventListener('click', async () => {
            if (!selectedPulseVal) {
                await window.showMessage('Select how you are feeling today before submitting.');
                return;
            }
            // supabase/assessment_terms.sql
            submitWellnessBtn.disabled = true;
            const { error } = await window.supabaseClient.rpc('save_pulse_checkin', { p_feeling: Number(selectedPulseVal) });
            submitWellnessBtn.disabled = false;
            if (error) {
                console.error('Could not save the pulse check-in:', error.message);
                await window.showMessage('Your check-in was not saved. Please try again later.');
                return;
            }
            closeWellnessModal();
            await window.showMessage("Thank you. Today's check-in is saved, and only you can see it.");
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

// REQUEST LEAVE MODAL HANDLER
async function populateLeaveModalJustification() {
    const loadEl = document.getElementById('modal-current-load');
    const exhaustionEl = document.getElementById('modal-exhaustion-index');
    const badgeEl = document.getElementById('modal-burnout-badge');

    if (loadEl) loadEl.textContent = '—';
    if (exhaustionEl) exhaustionEl.textContent = '—';
    if (badgeEl) {
        badgeEl.style.display = 'none';
        badgeEl.textContent = '';
    }

    try {
        let userId = null;
        if (window.supabaseClient) {
            const { data: { session } } = await window.supabaseClient.auth.getSession();
            userId = session?.user?.id;
        }

        let latestAssessment = window.latestBurnoutAssessment || null;
        if (!latestAssessment && window.supabaseClient && userId) {
            const { data: assessments } = await window.supabaseClient
                .from('burnout_assessments')
                .select('risk_index, ee_score')
                .eq('teacher_id', userId)
                .order('created_at', { ascending: false })
                .limit(1);
            if (assessments && assessments.length > 0) {
                latestAssessment = assessments[0];
            }
        }

        let programData = window.currentExtractedProgram || null;
        if (!programData && userId) {
            const cached = localStorage.getItem(`kandili_extracted_class_program_${userId}`);
            if (cached) {
                try { programData = JSON.parse(cached); } catch (e) {}
            }
        }
        if (!programData && window.supabaseClient && userId) {
            const { data: profile } = await window.supabaseClient
                .from('profiles')
                .select('class_program')
                .eq('id', userId)
                .single();
            if (profile && profile.class_program) {
                programData = profile.class_program;
            }
        }

        // The same workload as the dashboard and the principal's view.
        const workload = window.dashboardWorkload || window.calculateWLUDetails?.({ class_program: programData });
        if (workload?.totalHours && loadEl) {
            loadEl.textContent = `${workload.totalHours.toFixed(1)} hrs (${workload.totalJDS.toFixed(1)} WLU)`;
        }

        const riskIndex = latestAssessment?.risk_index != null ? latestAssessment.risk_index : null;
        if (riskIndex !== null && exhaustionEl) {
            const ee = latestAssessment?.ee_score;
            exhaustionEl.textContent = ee != null
                ? `EE ${Math.round(Number(ee) / 54 * 100)}% (${ee}/54) · Risk ${riskIndex}/100`
                : `Risk ${riskIndex}/100`;
        }

        if (badgeEl) {
            if (riskIndex !== null && window.riskTierFromIndex(riskIndex) === 'high') {
                badgeEl.textContent = 'Elevated Burnout Risk';
                badgeEl.style.display = 'inline-block';
                badgeEl.style.background = '#fee2e2';
                badgeEl.style.color = '#dc2626';
                badgeEl.style.fontSize = '0.72rem';
                badgeEl.style.fontWeight = '800';
                badgeEl.style.padding = '0.15rem 0.55rem';
                badgeEl.style.borderRadius = '999px';
            } else {
                badgeEl.style.display = 'none';
            }
        }
    } catch (err) {
        console.error("Error populating leave modal justification:", err);
    }
}
window.populateLeaveModalJustification = populateLeaveModalJustification;

document.addEventListener('DOMContentLoaded', () => {
    const leaveModal = document.getElementById('requestLeaveModal');
    const openLeaveBtns = document.querySelectorAll('#openLeaveModalBtn, a[href="#"][style*="Request Leave"]');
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
        const dateHint = document.getElementById('leaveDateHint');
        if (dateHint) {
            dateHint.textContent = sickLeave
                ? 'Sick leave can be filed for past dates when you return to school.'
                : 'This leave type must start today or on a future date.';
        }
    };
    leaveTypeSelect?.addEventListener('change', updateDateConstraints);
    startDate?.addEventListener('change', updateDateConstraints);
    updateDateConstraints();

    // Open Modal
    const openLeaveModal = async () => {
        if (!leaveModal) return;
        await populateLeaveModalJustification();
        leaveModal.classList.add('active');
        document.body.style.overflow = 'hidden';

        // Default dates to today
        const today = localToday();
        const sickLeave = leaveTypeSelect?.value === 'Sick Leave';
        if (startDate && (!startDate.value || (!sickLeave && startDate.value < today))) startDate.value = today;
        if (endDate && (!endDate.value || (!sickLeave && endDate.value < today))) endDate.value = today;
        updateDateConstraints();
    };

    openLeaveBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            openLeaveModal();
        });
    });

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
        submitBtn.addEventListener('click', async () => {
            const leaveType = document.getElementById('leaveTypeSelect')?.value;
            const startDate = document.getElementById('leaveStartDate')?.value;
            const endDate = document.getElementById('leaveEndDate')?.value;
            const substituteId = document.getElementById('substituteSelect')?.value || '';
            const reason = document.getElementById('leaveReasonTextarea')?.value.trim();
            const today = localToday();

            if (!startDate || !endDate) {
                await window.showMessage('Please select valid start and end dates.');
                return;
            }
            if (endDate < startDate) {
                await window.showMessage('The end date must be on or after the start date.');
                return;
            }
            if (leaveType !== 'Sick Leave' && startDate < today) {
                await window.showMessage('Vacation and personal leave must start today or on a future date.');
                return;
            }
            if (!reason) {
                await window.showMessage('Please provide a brief reason for your absence request.');
                return;
            }

            // Filed for the principal's approval (static/js/teacherRequests.js)
            submitBtn.disabled = true;
            try {
                const sent = await window.sendLeaveRequest({ leaveType, startDate, endDate, substituteId, reason });
                if (!sent) return;
                document.getElementById('leaveReasonTextarea').value = '';
                closeLeaveModal();
            } finally {
                submitBtn.disabled = false;
            }
        });
    }
});


document.addEventListener('DOMContentLoaded', async () => {
    await initTeacherDashboard();
});

// Initialize Dashboard & Populate Live Workload Tables
async function initTeacherDashboard() {
    try {
        const { data: { session } } = await window.supabaseClient.auth.getSession();
        if (!session) return;

        const userId = session.user.id;

        // Fetch User Profile
        const { data: profile, error: profileError } = await window.supabaseClient
            .from('profiles')
            .select('first_name, last_name, department, class_program')
            .eq('id', userId)
            .single();
        if (profileError) throw profileError;

        showSchoolYearOf(profile?.class_program);
        if (profile) {
            const welcomeText = document.getElementById('dashboardWelcomeHeading') || document.querySelector('.welcome-header h1');
            if (welcomeText) {
                const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
                welcomeText.textContent = fullName ? `Welcome back, ${fullName}` : 'Welcome back';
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

        // Reallocation requests still waiting for the principal, to mark those duties
        const { data: pendingReallocations } = await window.supabaseClient
            .from('teacher_requests')
            .select('duty_id, duty_title, school_year')
            .eq('teacher_id', userId)
            .eq('kind', 'reallocation')
            .eq('status', 'pending');

        // Update Official Workload Table
        renderOfficialWorkloadTable(teachingLoads || [], ancillaryDuties || [], pendingReallocations || []);
        window.dashboardWorkload = window.calculateWLUDetails?.({
            teaching_loads: teachingLoads || [],
            ancillary_duties: ancillaryDuties || [],
            class_program: profile?.class_program
        }) || null;
        showWorkloadPill(window.dashboardWorkload);
        showWorkloadWarning(window.dashboardWorkload, userId);

    } catch (err) {
        console.error("Failed to load teacher dashboard live data:", err);
    }
}

// Render Live Data into Team's Official Workload (From Class Program) Table
// "Workload: Optimal · 38.8 WLU" under the class profile, using the same
// calculation as the principal's view and the printed report.
function showWorkloadPill(workload) {
    const pill = document.getElementById('workloadPill');
    const text = document.getElementById('workloadPillText');
    if (!pill || !text || !workload) return;
    pill.className = 'workload-pill';
    if (!workload.totalHours) {
        text.textContent = 'No workload yet';
        return;
    }
    const level = window.workloadLevel(workload.totalJDS);
    pill.classList.add(`workload-pill--${level.key}`);
    text.textContent = `${level.label} · ${workload.totalJDS.toFixed(1)} WLU`;
    pill.title = `${workload.totalHours} hrs a week, weighted to ${workload.totalJDS.toFixed(1)} WLU`;
}

// Notice at the top of the dashboard for the two highest workload levels.
// Can be turned off on the Settings page.
function showWorkloadWarning(workload, userId) {
    const notice = document.getElementById('workloadWarning');
    if (!notice) return;
    const level = window.workloadLevel(workload?.totalJDS);
    notice.hidden = !['overload', 'maximized'].includes(level.key) || !window.alertEnabled(userId, 'notifWorkload');
    if (!notice.hidden) {
        document.getElementById('workloadWarningText').textContent =
            `Your workload is ${level.label}: ${workload.totalHours.toFixed(1)} hrs a week, weighted to ${workload.totalJDS.toFixed(1)} WLU. You can ask your principal to move a duty under My Requests.`;
    }
}

function renderOfficialWorkloadTable(teachingLoads, ancillaryDuties, pendingReallocations = []) {
    const tableBody = document.querySelector('#official-workload-section .data-table tbody') || document.querySelector('.data-table tbody');
    if (!tableBody) return;

    if (teachingLoads.length === 0 && ancillaryDuties.length === 0) {
        // If already populated by class program, do not overwrite with empty state
        const existingRows = tableBody.querySelectorAll('tr');
        const isPopulated = Array.from(existingRows).some(r => !r.textContent.includes('No workload records found'));
        if (isPopulated) return;

        tableBody.innerHTML = `
            <tr>
                <td colspan="7" style="text-align: center; padding: 1.5rem; color: #64748b;">
                    No workload records found. Choose your class program (spreadsheet or clear photo) above and click <strong>Upload Program</strong> to populate your schedule.
                </td>
            </tr>`;
        return;
    }

    tableBody.innerHTML = '';

    // Render Teaching Loads Rows
    teachingLoads.forEach(load => {
        const hours = (load.minutes_per_week / 60).toFixed(1);
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${escapeHtml(load.subject_category)}</strong></td>
            <td>${escapeHtml(load.grade_level || 'Grade Level')}</td>
            <td>MON-FRI</td>
            <td>${load.minutes_per_week} mins/wk</td>
            <td><span class="badge" style="background:#e0f2fe; color:#0369a1; padding:2px 8px; border-radius:4px; font-size:0.8rem;">Teaching</span></td>
            <td>${hours} hrs</td>
            <td><span class="status-badge status-confirmed"><i class="fas fa-check"></i> Assigned</span></td>
        `;
        tableBody.appendChild(tr);
    });

    // Render Ancillary Duties Rows. A duty's id changes when the class program
    // is re-uploaded, so a request also matches by title and school year.
    const sameTitle = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    ancillaryDuties.forEach(duty => {
        const requested = pendingReallocations.some(req => req.duty_id === duty.id
            || (sameTitle(req.duty_title, duty.duty_title) && (req.school_year || null) === (duty.school_year || null)));
        const status = requested
            ? '<span class="status-badge status-pending" title="Your principal has not decided yet"><i class="fas fa-clock"></i> Reallocation requested</span>'
            : '<span class="status-badge status-confirmed"><i class="fas fa-check"></i> Assigned</span>';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${escapeHtml(duty.duty_title)}</strong></td>
            <td>School Wide</td>
            <td>-</td>
            <td>-</td>
            <td><span class="badge" style="background:#fef3c7; color:#b45309; padding:2px 8px; border-radius:4px; font-size:0.8rem;">Ancillary</span></td>
            <td style="color: #C8102E; font-weight: 600;">${duty.hours_per_week} hrs</td>
            <td>${status}</td>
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
            const [teachingResult, ancillaryResult] = await Promise.all([
                window.supabaseClient.from('teaching_loads').select('*').eq('teacher_id', userId).eq('school_year', schoolYear),
                window.supabaseClient.from('ancillary_duties').select('*').eq('teacher_id', userId).eq('school_year', schoolYear)
            ]);
            const error = teachingResult.error || ancillaryResult.error;
            if (error) throw error;

            await printWorkloadReport(userId, {
                teachingLoads: teachingResult.data || [],
                ancillaryDuties: ancillaryResult.data || [],
                schoolYear,
                // The saved class program records the trimester it was uploaded for.
                term: window.currentExtractedProgram?.schoolYear === schoolYear ? window.currentExtractedProgram.term : null
            });
        } catch (error) {
            console.error('Could not generate workload report:', error);
            await window.showMessage(`Could not generate the report: ${error.message || error}`);
        } finally {
            button.disabled = false;
        }
    });
}

/**
 * Fills the hidden print report with the given workload and opens the print
 * dialog. versionNote marks a printout of an archived class program.
 */
async function printWorkloadReport(userId, { teachingLoads, ancillaryDuties, schoolYear, term = null, versionNote = '' }) {
    const [profileResult, assessmentResult] = await Promise.all([
        window.supabaseClient.from('profiles').select('*').eq('id', userId).single(),
        window.supabaseClient.from('burnout_assessments').select('*').eq('teacher_id', userId).order('created_at', { ascending: false }).limit(1)
    ]);
    const error = profileResult.error || assessmentResult.error;
    if (error) throw error;

    const profile = profileResult.data || {};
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
    const school = profile.school || profile.assigned_institution || 'Not set';
    const riskLevel = assessment
        ? { high: 'High', moderate: 'Moderate', low: 'Low' }[window.riskTierFromIndex(assessment.risk_index)]
        : 'Not assessed';
    const setText = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value == null || value === '' ? 'Not set' : String(value);
    };

    setText('printSchoolName', school);
    document.getElementById('printAcademicPeriod').textContent = `SY ${schoolYear}${term ? ` · Trimester ${term}` : ''}`;
    setText('printGeneratedDate', new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }));
    setText('printTeacherCode', profile.teacher_code || 'Not assigned');
    setText('printTeacherRole', profile.role || 'Teacher');
    setText('printPlantillaNumber', profile.plantilla_item_no);
    setText('printEmployeeId', profile.deped_employee_id);
    setText('printGradeLevel', profile.grade_level || profile.department);
    setText('printTeacherSchool', school);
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

    const versionNoteEl = document.getElementById('printVersionNote');
    if (versionNoteEl) {
        versionNoteEl.textContent = versionNote;
        versionNoteEl.hidden = !versionNote;
    }

    window.print();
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
        // This trimester's switch (supabase/assessment_terms.sql); null before that file is run.
        const { data: status } = await window.supabaseClient.rpc('my_assessment_status');
        showNextAssessmentDue(latest?.created_at, status, window.alertEnabled(userId, 'notifAssessment'));
        if (!latest) return;
        const risk = Number(latest.risk_index);
        showBurnoutWarning(risk, latest.created_at, userId);
        const riskLevel = { high: 'High', moderate: 'Moderate', low: 'Low' }[window.riskTierFromIndex(risk)];
        const riskIndex = document.getElementById('burnoutRiskIndex');
        if (riskIndex) riskIndex.innerHTML = `${risk.toFixed(0)}<span class="risk-index-max">/100</span>`;
        setDashboardText('burnoutEmotionalScore', `${Math.round(Number(latest.ee_score) / 54 * 100)}% (${latest.ee_score}/54)`);
        setDashboardText('burnoutRiskLevel', `${riskLevel} (${risk.toFixed(1)}/100)`);
        setDashboardText('burnoutLastAssessment', new Date(latest.created_at).toLocaleDateString());
    } catch (error) {
        console.error('Could not load the latest burnout assessment:', error);
    }
}

// Notice at the top of the dashboard while the latest assessment is High.
// Can be turned off on the Settings page.
function showBurnoutWarning(risk, takenAt, userId) {
    const notice = document.getElementById('burnoutWarning');
    if (!notice) return;
    notice.hidden = window.riskTierFromIndex(risk) !== 'high' || !window.alertEnabled(userId, 'notifBurnout');
    if (notice.hidden) return;
    const takenOn = new Date(takenAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    document.getElementById('burnoutWarningText').textContent =
        `Your burnout risk was High (${Math.round(risk)}/100) on ${takenOn}. This is not a medical diagnosis. Please consider talking to your principal or someone you trust. You can also ask to move a duty under My Requests.`;
}

// Once per trimester. Without trimester dates, about one trimester's length.
const ASSESSMENT_INTERVAL_DAYS = 90;

function showNextAssessmentDue(lastTakenAt, status = null, remind = true) {
    const element = document.getElementById('burnoutNextDue');
    if (!element) return;
    const formatDate = (date) => date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

    let text;
    let overdue = true;
    let reason = lastTakenAt ? 'Last taken over 90 days ago' : 'No assessment on record';
    if (status?.term) {
        overdue = status.open && !status.taken_at;
        reason = `Not taken yet for Trimester ${status.term}`;
        text = status.taken_at ? `Done for Trimester ${status.term}`
            : status.open ? `Now (Trimester ${status.term})` : `Closed for Trimester ${status.term}`;
    } else if (!lastTakenAt) {
        text = 'Now (no assessment on record)';
    } else {
        const due = new Date(lastTakenAt);
        due.setDate(due.getDate() + ASSESSMENT_INTERVAL_DAYS);
        overdue = due <= new Date();
        text = overdue ? `Overdue since ${formatDate(due)}` : formatDate(due);
    }
    element.textContent = text;
    element.classList.toggle('text-crimson', overdue);
    element.classList.toggle('font-bold', overdue);

    // The "assessment due" pop-up in teacherdashboard.html waits for this.
    window.kandiliAssessmentDue = { due: overdue && remind, lastTakenAt: lastTakenAt || null, reason };
    document.dispatchEvent(new CustomEvent('kandili:assessment-due', { detail: window.kandiliAssessmentDue }));
}

function setDashboardText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}
