// Principal dashboard: workload (WLU) and burnout overview, computed per DepEd DO 5, s. 2024.

let workloadChartInstance = null;
let distributionChartInstance = null;

document.addEventListener('DOMContentLoaded', async () => {
    await loadPrincipalDashboardData();
    setupNavigationEvents();
    setupDirectorySearch();
});

function setupNavigationEvents() {
    // Refresh Button
    const refreshBtn = document.querySelector('.theme-nav__refresh');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            refreshBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Refreshing...`;
            await loadPrincipalDashboardData();
            refreshBtn.innerHTML = `<i class="fas fa-sync-alt"></i> Refresh`;
        });
    }

    // Keep the sidebar highlight in sync with in-page section links
    const sidebarLinks = document.querySelectorAll('.app-sidebar-link');
    sidebarLinks.forEach((link) => {
        link.addEventListener('click', () => {
            if (!link.getAttribute('href')?.startsWith('#')) return;
            sidebarLinks.forEach((l) => l.classList.remove('active'));
            link.classList.add('active');
        });
    });
}

async function loadPrincipalDashboardData() {
    try {
        if (!window.supabaseClient) {
            console.error("Supabase client not loaded.");
            return;
        }

        // Fetch Principal's Session & Profile
        const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
        if (sessionError || !session || !session.user) {
            console.warn("No active session found.");
            return;
        }

        const { data: principalProfile, error: profileError } = await window.supabaseClient
            .from('profiles')
            .select('school, assigned_institution')
            .eq('id', session.user.id)
            .single();

        if (profileError) {
            console.error("Error loading principal profile:", profileError.message);
        }

        const principalSchool = principalProfile?.school || principalProfile?.assigned_institution;

        // Handle Missing School Guard
        if (!principalSchool) {
            console.warn("No school assigned to your profile.");
            const errorMessage = "No school assigned to your profile. Please contact Admin.";

            renderDynamicBannerStats(0, 0, 0);
            updatePrincipalSummaryCards({
                totalTeachers: 0,
                totalTeachingHrs: "0.0",
                totalAncillaryHrs: "0.0",
                underloadedCount: 0,
                optimalCount: 0,
                highCount: 0,
                maximizedCount: 0,
                overloadedCount: 0
            });
            renderBurnoutSummaryCards([]);
            renderInstitutionalSummary([], errorMessage);

            const tableBody = document.querySelector('#facultyTableBody');
            if (tableBody) {
                tableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 2rem; color: #dc2626; font-weight: 500;">${errorMessage}</td></tr>`;
            }

            const directoryGrid = document.querySelector('.directory-grid');
            if (directoryGrid) {
                directoryGrid.innerHTML = `<div class="info-box" style="grid-column: 1 / -1; text-align: center; padding: 2rem; color: #dc2626; font-weight: 500;">${errorMessage}</div>`;
            }

            const hotlistPanel = document.querySelector('.hotlist-panel');
            if (hotlistPanel) {
                hotlistPanel.innerHTML = `<div style="text-align:center; padding: 1.5rem; color: #dc2626; font-weight: 500;">${errorMessage}</div>`;
            }

            const distCanvas = document.getElementById('distributionChart');
            if (distCanvas && distCanvas.parentElement) {
                distCanvas.parentElement.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:100%; min-height:220px; color:#dc2626; font-size:0.9rem; font-weight:500;">${errorMessage}</div>`;
            }
            return;
        }

        // Filter Teachers by Role and Principal's School
        const { data: schoolTeachers, error } = await window.supabaseClient
            .from('profiles')
            .select(`
                id,
                first_name,
                last_name,
                department,
                role,
                teacher_code,
                school,
                grade_level,
                advisory_class,
                class_program,
                teaching_loads ( minutes_per_week, school_year ),
                ancillary_duties ( * ),
                burnout_assessments ( * )
            `)
            .eq('role', 'teacher')
            .eq('school', principalSchool);
        // Only this school year's workload counts.
        const teachers = (schoolTeachers || []).map((teacher) => window.forSchoolYear(teacher, window.currentSchoolYear()));

        if (error) {
            console.error("Error fetching principal dashboard data:", error.message);
            return;
        }

        let totalSchoolTeachingHrs = 0;
        let totalSchoolAncillaryHrs = 0;
        let overloadedCount = 0;
        let maximizedCount = 0;
        let highCount = 0;
        let optimalCount = 0;
        let underloadedCount = 0;

        let completedPulseCount = 0;
        let totalRiskScoreSum = 0;

        const deptMap = {};

        const processedTeachers = teachers.map((teacher, index) => {
            // Use unified window engine if available, or compute fallback inline
            const wlu = window.calculateWLUDetails(teacher);

            totalSchoolTeachingHrs += (wlu.teachingHours || 0);
            totalSchoolAncillaryHrs += (wlu.ancillaryHours || 0) + (wlu.assignmentHours || 0);

            // Increment WLU counters based on classification
            if (wlu.status === 'OVERLOAD' || wlu.status === 'OVERLOADED') overloadedCount++;
            else if (wlu.status === 'MAXIMIZED') maximizedCount++;
            else if (wlu.status === 'HIGH') highCount++;
            else if (wlu.status === 'OPTIMAL') optimalCount++;
            else underloadedCount++;

            // Department Aggregation (JDS/WLU)
            const deptName = teacher.department || 'General Education';
            if (!deptMap[deptName]) {
                deptMap[deptName] = { totalWLU: 0, count: 0 };
            }
            deptMap[deptName].totalWLU += wlu.totalJDS;
            deptMap[deptName].count += 1;

            // Unified Burnout Classification (Latest assessment only; unassessed stays null)
            const burnout = (typeof window.classifyBurnoutStatus === 'function')
                ? window.classifyBurnoutStatus(teacher)
                : { hasAssessment: false, riskIndex: null, tier: 'unassessed', label: 'UNASSESSED' };

            if (burnout.hasAssessment) {
                completedPulseCount++;
                totalRiskScoreSum += burnout.riskIndex;
            }

            const tCode = teacher.teacher_code || '—';

            return {
                ...teacher,
                teacherCode: tCode,
                fullName: `${teacher.last_name || ''}, ${teacher.first_name || 'Teacher'}`,
                totalLoadHrs: wlu.totalHours,
                totalJDS: wlu.totalJDS,
                hasAssessment: burnout.hasAssessment,
                riskIndex: burnout.riskIndex,
                burnoutTier: burnout.tier,
                burnoutLabel: burnout.label,
                status: wlu.status
            };
        });

        // Render Top Banner Stats
        renderDynamicBannerStats(processedTeachers.length, completedPulseCount, totalRiskScoreSum);

        // Update Workload Summary Metric Cards
        updatePrincipalSummaryCards({
            totalTeachers: teachers.length,
            totalTeachingHrs: totalSchoolTeachingHrs.toFixed(1),
            totalAncillaryHrs: totalSchoolAncillaryHrs.toFixed(1),
            underloadedCount: underloadedCount,
            optimalCount: optimalCount,
            highCount: highCount,
            maximizedCount: maximizedCount,
            overloadedCount: overloadedCount
        });

        // Burnout assessment summary cards
        renderBurnoutSummaryCards(processedTeachers);
        renderInstitutionalSummary(processedTeachers);

        // Render Table & Charts
        renderPrincipalFacultyTable(processedTeachers);
        await renderPrincipalCharts(processedTeachers, {
            underloadedCount,
            optimalCount,
            highCount,
            maximizedCount,
            overloadedCount
        });

        // Render Side Analytics Modules
        renderDepartmentTracker(deptMap);
        renderHighRiskHotlist(processedTeachers);
        renderPulseCompliancePanel(processedTeachers, completedPulseCount, totalRiskScoreSum);
        renderReallocationPlan(processedTeachers);
        if (typeof window.renderPrincipalRequests === 'function') {
            await window.renderPrincipalRequests(processedTeachers);
        }

    } catch (err) {
        console.error("Failed to render principal workspace:", err);
    }
}

function updatePrincipalSummaryCards(metrics) {
    const underloaded = metrics.underloadedCount || 0;
    const optimal = metrics.optimalCount || 0;
    const highAndMax = (metrics.maximizedCount || 0) + (metrics.highCount || 0);
    const overloaded = metrics.overloadedCount || 0;

    // Direct Target by Element IDs
    const underloadEl = document.getElementById('count-underload');
    const optimalEl = document.getElementById('count-optimal');
    const maximizedEl = document.getElementById('count-maximized');
    const overloadedEl = document.getElementById('count-overload');

    if (underloadEl) underloadEl.innerText = underloaded;
    if (optimalEl) optimalEl.innerText = optimal;
    if (maximizedEl) maximizedEl.innerText = highAndMax;
    if (overloadedEl) overloadedEl.innerText = overloaded;

    // Fallback Target by CSS Card Classes
    const cardInfoNum = document.querySelector('.risk-card--info .risk-card-number');
    const cardLowNum = document.querySelector('.risk-card--low .risk-card-number');
    const cardModNum = document.querySelector('.risk-card--moderate .risk-card-number');
    const cardCritNum = document.querySelector('.risk-card--critical .risk-card-number');

    if (cardInfoNum && !underloadEl) cardInfoNum.innerText = underloaded;
    if (cardLowNum && !optimalEl) cardLowNum.innerText = optimal;
    if (cardModNum && !maximizedEl) cardModNum.innerText = highAndMax;
    if (cardCritNum && !overloadedEl) cardCritNum.innerText = overloaded;

    // Header Metrics Cards
    const teacherCountEl = document.querySelector('.metric-card--teachers .metric-value');
    const teachingHrsEl = document.querySelector('.metric-card--teaching .metric-value');
    const ancillaryHrsEl = document.querySelector('.metric-card--ancillary .metric-value');

    if (teacherCountEl) teacherCountEl.innerText = metrics.totalTeachers || 0;
    if (teachingHrsEl) teachingHrsEl.innerText = `${metrics.totalTeachingHrs || 0} hrs`;
    if (ancillaryHrsEl) ancillaryHrsEl.innerText = `${metrics.totalAncillaryHrs || 0} hrs`;
}

function renderBurnoutSummaryCards(teachers) {
    let lowCount = 0;
    let modCount = 0;
    let highCount = 0;
    let unassessedCount = 0;

    teachers.forEach(teacher => {
        if (teacher.burnoutTier === 'high') {
            highCount++;
        } else if (teacher.burnoutTier === 'moderate') {
            modCount++;
        } else if (teacher.burnoutTier === 'low') {
            lowCount++;
        } else {
            unassessedCount++;
        }
    });

    const lowEl = document.getElementById('burnout-count-low');
    const modEl = document.getElementById('burnout-count-moderate');
    const highEl = document.getElementById('burnout-count-high');
    const unassessedEl = document.getElementById('burnout-count-unassessed');

    if (lowEl) lowEl.innerText = lowCount;
    if (modEl) modEl.innerText = modCount;
    if (highEl) highEl.innerText = highCount;
    if (unassessedEl) unassessedEl.innerText = unassessedCount;
}

// Schoolwide Institutional Health Summary: average WLU overall and by teaching
// model (Grades 1-3 self-contained, Grades 4-6 departmentalized), and the
// average Risk Index. Teachers with no workload this school year are left out
// of the load averages and counted in the footnote instead.
function renderInstitutionalSummary(teachers, problem) {
    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };
    const setLevel = (id, level) => {
        const box = document.getElementById(id)?.closest('.health-box');
        if (!box) return;
        if (level) box.dataset.level = level;
        else delete box.dataset.level;
    };
    const setValue = (id, main, unit) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = main;
        if (unit) {
            const small = document.createElement('small');
            small.textContent = unit;
            el.appendChild(small);
        }
    };
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const badge = document.getElementById('healthBadge');
    const setBadge = (kind, icon, text) => {
        if (!badge) return;
        badge.className = `health-badge health-badge--${kind}`;
        badge.innerHTML = `<i class="fas ${icon}"></i> `;
        badge.appendChild(document.createTextNode(text));
    };

    setText('healthSchoolYear', typeof window.currentSchoolYear === 'function' ? window.currentSchoolYear() : '—');

    if (problem) {
        ['healthAvgLoad', 'healthPrimaryLoad', 'healthIntermediateLoad', 'healthBurnoutAvg'].forEach((id) => { setValue(id, '—'); setLevel(id, null); });
        ['healthAvgLoadNote', 'healthPrimaryNote', 'healthIntermediateNote', 'healthBurnoutNote'].forEach((id) => setText(id, problem));
        setText('healthFootnote', '');
        setBadge('muted', 'fa-circle-info', 'No data');
        return;
    }

    const withLoad = teachers.filter((t) => (t.totalJDS || 0) > 0);
    const average = (list, key) => list.reduce((sum, t) => sum + (Number(t[key]) || 0), 0) / list.length;

    const describeGroup = (valueId, noteId, group, emptyText) => {
        if (!group.length) {
            setValue(valueId, '—');
            setLevel(valueId, null);
            setText(noteId, emptyText);
            return;
        }
        const avgWlu = average(group, 'totalJDS');
        const avgHours = average(group, 'totalLoadHrs');
        const level = window.workloadLevel(avgWlu);
        setValue(valueId, avgWlu.toFixed(1), 'WLU');
        setLevel(valueId, level.key);
        setText(noteId, `${level.label} · ${avgHours.toFixed(1)} hrs/week on average · ${plural(group.length, 'teacher')}`);
    };

    describeGroup('healthAvgLoad', 'healthAvgLoadNote', withLoad,
        teachers.length ? 'No workload records for this school year yet' : 'No teachers registered at your school yet');

    const primary = withLoad.filter((t) => { const g = window.teacherGradeNumber(t); return g !== null && g <= 3; });
    const intermediate = withLoad.filter((t) => { const g = window.teacherGradeNumber(t); return g !== null && g >= 4; });
    describeGroup('healthPrimaryLoad', 'healthPrimaryNote', primary, 'No Grades 1–3 teacher with workload records');
    describeGroup('healthIntermediateLoad', 'healthIntermediateNote', intermediate, 'No Grades 4–6 teacher with workload records');

    const assessed = teachers.filter((t) => t.hasAssessment && Number.isFinite(Number(t.riskIndex)));
    if (assessed.length) {
        const avgRisk = average(assessed, 'riskIndex');
        const tier = window.riskTierFromIndex(avgRisk);
        const tierLabel = { low: 'Low risk', moderate: 'Moderate risk', high: 'High risk' }[tier];
        setValue('healthBurnoutAvg', avgRisk.toFixed(1), '/ 100');
        setLevel('healthBurnoutAvg', tier === 'high' ? 'critical' : tier);
        setText('healthBurnoutNote', `${tierLabel} · ${assessed.length} of ${plural(teachers.length, 'teacher')} assessed`);
    } else {
        setValue('healthBurnoutAvg', '—');
        setLevel('healthBurnoutAvg', null);
        setText('healthBurnoutNote', teachers.length ? 'No burnout assessments yet' : 'No teachers registered at your school yet');
    }

    const noLoad = teachers.length - withLoad.length;
    const noGrade = withLoad.filter((t) => window.teacherGradeNumber(t) === null).length;
    const notes = [];
    if (noLoad) notes.push(`${plural(noLoad, 'teacher')} with no workload records for this school year ${noLoad === 1 ? 'is' : 'are'} not in the load averages.`);
    if (noGrade) notes.push(`${plural(noGrade, 'teacher')} with no grade level on file ${noGrade === 1 ? 'is' : 'are'} counted in the overall average only.`);
    setText('healthFootnote', notes.join(' '));

    if (!teachers.length) setBadge('muted', 'fa-circle-info', 'No teachers yet');
    else if (!noLoad) setBadge('ok', 'fa-check-circle', `All ${plural(teachers.length, 'teacher')} have workload records`);
    else setBadge('warn', 'fa-triangle-exclamation', `${withLoad.length} of ${teachers.length} have workload records`);
}

function renderDynamicBannerStats(totalFacultyCount, assessedCount, totalRiskSum) {
    const facultyCountEl = document.querySelector('.welcome-stats-box .stat-val--blue');
    const wellnessEl = document.querySelector('.welcome-stats-box .stat-val--green-light');

    if (facultyCountEl) facultyCountEl.innerText = `${totalFacultyCount} Members`;
    if (wellnessEl) {
        if (assessedCount > 0) {
            const avgRisk = totalRiskSum / assessedCount;
            const wellnessPercent = Math.max(0, (100 - avgRisk)).toFixed(1);
            wellnessEl.innerText = `${wellnessPercent}% Balanced`;
        } else {
            wellnessEl.innerText = 'Awaiting Pulse';
        }
    }
}

function renderDepartmentTracker(deptMap) {
    const deptContainer = document.querySelector('.side-card');
    if (!deptContainer) return;

    let html = `
        <h4 class="dept-tracker-title" style="color: #0f172a; margin-top: 0; margin-bottom: 1rem; font-size: 1.05rem;">
            <i class="fas fa-chart-bar" style="color: #0038A8;"></i> Dept. Workload Distribution
        </h4>
    `;

    const deptEntries = Object.entries(deptMap);
    if (deptEntries.length === 0) {
        html += `<p style="font-size: 0.85rem; color: #64748b;">No department records found.</p>`;
    } else {
        deptEntries.forEach(([dept, data]) => {
            const avgWLU = parseFloat((data.totalWLU / data.count).toFixed(1));
            const level = window.workloadLevel(avgWLU);
            const statusText = level.label;
            const barColor = { overload: '#dc2626', maximized: '#d97706', high: '#f59e0b', optimal: '#059669', underload: '#0284c7' }[level.key];
            const percentage = Math.min(100, Math.round((avgWLU / 75) * 100));

            html += `
                <div class="dept-row" style="margin-bottom: 0.85rem;">
                    <div class="dept-header" style="display: flex; justify-content: space-between; font-size: 0.82rem; margin-bottom: 0.25rem;">
                        <span class="dept-name" style="font-weight: 600; color: #334155;">${escapeDashboardHtml(dept)}</span>
                        <span class="dept-score" style="color: ${barColor}; font-weight: 700;">Avg: ${avgWLU} WLU (${statusText})</span>
                    </div>
                    <div class="dept-bar-track" style="background: #f1f5f9; height: 8px; border-radius: 4px; overflow: hidden;">
                        <div class="dept-bar-fill" style="width: ${percentage}%; background: ${barColor}; height: 100%; transition: all 0.4s ease;"></div>
                    </div>
                </div>
            `;
        });
    }

    html += `
        <p class="dept-tracker-footer" style="font-size: 0.78rem; color: #64748b; margin-top: 1rem; margin-bottom: 0; line-height: 1.4;">
            <i class="fas fa-circle-info"></i> Aggregated Job Demand Score (JDS/WLU) per department.
        </p>
    `;

    deptContainer.innerHTML = html;
}

function renderHighRiskHotlist(teachers) {
    const hotlistPanel = document.querySelector('.hotlist-panel');
    if (!hotlistPanel) return;

    const highRisk = teachers.filter(t => (t.hasAssessment && t.riskIndex >= 70) || t.status === 'OVERLOAD' || t.status === 'OVERLOADED');
    const hiddenStrain = teachers.filter(t => t.hasAssessment && t.riskIndex >= 65 && t.totalJDS <= 54);

    let html = `
        <div class="hotlist-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem;">
            <h3 style="color: #dc2626; margin: 0; font-size: 1.2rem; font-weight: 700;">
                <i class="fas fa-exclamation-triangle"></i> High Risk Teacher Hotlist
            </h3>
            <span style="background: #ffe4e6; color: #881337; border: 1px solid #fecdd3; padding: 0.25rem 0.75rem; border-radius: 999px; font-size: 0.8rem; font-weight: 700;">
                ${highRisk.length} Alert${highRisk.length === 1 ? '' : 's'}
            </span>
        </div>
    `;

    if (highRisk.length === 0) {
        html += `
            <div style="padding: 1.25rem; text-align: center; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; color: #15803d; font-size: 0.9rem;">
                <i class="fas fa-check-circle" style="margin-right: 6px;"></i> All faculty profiles are operating within safe WLU parameters.
            </div>
        `;
    } else {
        const severity = (t) => (t.hasAssessment && t.riskIndex >= 70 ? 2 : 0) + (t.totalJDS > 75 ? 1 : 0);
        html += '<div class="hotlist-list">';
        [...highRisk].sort((a, b) => severity(b) - severity(a) || (b.riskIndex || 0) - (a.riskIndex || 0)).forEach(teacher => {
            const burnoutFlag = teacher.hasAssessment && teacher.riskIndex >= 70;
            const overloadFlag = teacher.totalJDS > 75;
            html += `
                <div class="hotlist-item hotlist-item--critical">
                    <div class="hotlist-item-left">
                        <span class="hotlist-code">${escapeDashboardHtml(teacher.fullName)} <small>${escapeDashboardHtml(teacher.teacherCode)}</small></span>
                        <span class="hotlist-flags">
                            ${burnoutFlag ? `<span class="wl-badge wl-badge--overload"><i class="fas fa-heart-crack"></i> High burnout ${teacher.riskIndex}/100</span>` : ''}
                            ${overloadFlag ? `<span class="wl-badge wl-badge--overload"><i class="fas fa-weight-hanging"></i> Overload ${teacher.totalJDS} WLU</span>` : `<span class="wl-badge wl-badge--neutral">${teacher.totalJDS} WLU</span>`}
                            ${!teacher.hasAssessment ? '<span class="wl-badge wl-badge--neutral">MBI unassessed</span>' : ''}
                        </span>
                    </div>
                    <div class="hotlist-item-right">
                        <button class="hotlist-btn" type="button" onclick="window.location.href='burnout_reports_directory.html?tier=high'">
                            <i class="fas fa-file-invoice"></i> Diagnostic
                        </button>
                    </div>
                </div>
            `;
        });
        html += '</div>';
    }

    html += `
        <div class="hotlist-hidden-flag" style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 0.85rem 1rem; display: flex; justify-content: space-between; align-items: center; margin-top: 1rem;">
            <div class="hidden-flag-content" style="font-size: 0.83rem; color: #334155;">
                <i class="fas fa-flag" style="color: #d97706; margin-right: 0.4rem;"></i> 
                <strong>Hidden Strain Flag:</strong> ${hiddenStrain.length} Faculty entries report high emotional fatigue despite optimal WLU scores (&le;54 WLU).
            </div>
            <button class="hidden-flag-link" onclick="window.location.href='burnout_reports_directory.html?tier=moderate'" style="background: transparent; border: none; color: #0038A8; font-weight: 700; font-size: 0.82rem; cursor: pointer;">
                Inspect Roster &rarr;
            </button>
        </div>
    `;

    hotlistPanel.innerHTML = html;
}

// Display only: suggests moving ancillary duties from overloaded teachers to
// underloaded ones, using the WLU weights from calculateWLUDetails. Teachers
// whose latest assessment is High are never suggested for an extra duty.
const OVERLOAD_WLU = 75;
const OPTIMAL_CEILING_WLU = 54;

function escapeDashboardHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function workloadBadge(jds) {
    if (jds > OVERLOAD_WLU) return '<span class="wl-badge wl-badge--overload">Overload</span>';
    if (jds >= 54) return '<span class="wl-badge wl-badge--high">High</span>';
    if (jds >= 36) return '<span class="wl-badge wl-badge--optimal">Optimal</span>';
    return '<span class="wl-badge wl-badge--underload">Underload</span>';
}

function buildReallocationPlan(teachers) {
    const donors = teachers
        .filter((t) => t.totalJDS > OVERLOAD_WLU)
        .map((t) => ({ teacher: t, projected: t.totalJDS }))
        .sort((a, b) => b.projected - a.projected);
    const underloaded = teachers.filter((t) => t.totalJDS < 36);
    const recipients = underloaded
        .filter((t) => t.burnoutTier !== 'high')
        .map((t) => ({ teacher: t, projected: t.totalJDS }));

    const suggestions = [];
    donors.forEach((donor) => {
        const duties = (donor.teacher.ancillary_duties || [])
            .map((duty) => {
                const hours = parseFloat(duty.hours_per_week || duty.hours || 0) || 0;
                const special = window.isSpecialAssignment(duty);
                return { id: duty.id, title: window.dutyTitle(duty) || 'Ancillary duty', hours, special, wlu: hours * (special ? 2.0 : 1.5) };
            })
            .filter((duty) => duty.wlu > 0)
            .sort((a, b) => b.wlu - a.wlu);

        duties.forEach((duty) => {
            if (donor.projected <= OVERLOAD_WLU) return;
            const recipient = recipients
                .filter((r) => r.projected + duty.wlu <= OPTIMAL_CEILING_WLU)
                .sort((a, b) => a.projected - b.projected)[0];
            if (!recipient) return;

            const donorBefore = donor.projected;
            const recipientBefore = recipient.projected;
            donor.projected = parseFloat((donor.projected - duty.wlu).toFixed(2));
            recipient.projected = parseFloat((recipient.projected + duty.wlu).toFixed(2));
            suggestions.push({ duty, donor: donor.teacher, recipient: recipient.teacher, donorBefore, donorAfter: donor.projected, recipientBefore, recipientAfter: recipient.projected });
        });
    });

    return { suggestions, overloadedCount: donors.length, underloadedCount: underloaded.length, heldBackCount: underloaded.length - recipients.length };
}

function renderReallocationPlan(teachers) {
    const tableBody = document.querySelector('#reallocationTable tbody');
    const intro = document.querySelector('.reallocation-intro');
    const summary = document.getElementById('reallocationSummary');
    if (!tableBody) return;

    const { suggestions, overloadedCount, underloadedCount, heldBackCount } = buildReallocationPlan(teachers);

    if (summary) {
        summary.innerHTML = `
            <span class="realloc-chip realloc-chip--overload"><strong>${overloadedCount}</strong> Overloaded</span>
            <span class="realloc-chip realloc-chip--underload"><strong>${underloadedCount}</strong> Underloaded</span>
            <span class="realloc-chip realloc-chip--plan"><strong>${suggestions.length}</strong> Suggested transfer${suggestions.length === 1 ? '' : 's'}</span>`;
    }

    if (intro) {
        if (overloadedCount === 0) intro.textContent = 'No teacher is above 75 WLU this school year, so no reallocation is needed.';
        else if (suggestions.length === 0) intro.textContent = underloadedCount === 0
            ? 'Some teachers are overloaded, but no underloaded teacher is available to take on their ancillary duties.'
            : heldBackCount === underloadedCount
            ? 'Some teachers are overloaded, but every underloaded teacher has a high burnout risk, so no extra duties are suggested.'
            : 'Some teachers are overloaded, but none of their recorded ancillary duties fit within an underloaded teacher\'s capacity (up to 54 WLU).';
        else intro.textContent = 'Each row moves one ancillary duty from an overloaded teacher (above 75 WLU) to an underloaded teacher (below 36 WLU), without pushing the receiving teacher past 54 WLU. Nothing changes until you press Apply; both teachers are then notified.';
        if (overloadedCount && heldBackCount && heldBackCount < underloadedCount) {
            intro.textContent += ` ${heldBackCount} underloaded ${heldBackCount === 1 ? 'teacher is' : 'teachers are'} left out because of a high burnout risk.`;
        }
    }

    if (suggestions.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="6" class="realloc-empty">No reallocation suggestions at this time.</td></tr>';
        return;
    }

    tableBody.innerHTML = suggestions.map((s) => {
        const resolved = s.donorAfter <= OVERLOAD_WLU;
        return `
        <tr>
            <td data-label="Task / Ancillary Duty">
                <span class="realloc-duty">${escapeDashboardHtml(s.duty.title)}</span>
                <span class="realloc-sub">${s.duty.hours.toFixed(1)} hrs/wk · ${s.duty.wlu.toFixed(1)} WLU${s.duty.special ? ' · Special assignment' : ''}</span>
            </td>
            <td data-label="Current Holder">
                <span class="realloc-name">${escapeDashboardHtml(s.donor.fullName)}</span>
                <span class="realloc-sub">${escapeDashboardHtml(s.donor.teacherCode)}</span>
                ${workloadBadge(s.donorBefore)}
            </td>
            <td data-label="Suggested Transfer">
                <span class="realloc-name">${escapeDashboardHtml(s.recipient.fullName)}</span>
                <span class="realloc-sub">${escapeDashboardHtml(s.recipient.teacherCode)}</span>
                ${workloadBadge(s.recipientBefore)}
                ${s.recipient.hasAssessment ? '' : '<span class="realloc-sub">Burnout not assessed yet</span>'}
            </td>
            <td data-label="Load Impact">
                <span class="realloc-impact realloc-impact--down"><i class="fas fa-arrow-down"></i> ${s.donorBefore.toFixed(1)} &rarr; ${s.donorAfter.toFixed(1)} WLU</span>
                <span class="realloc-impact realloc-impact--up"><i class="fas fa-arrow-up"></i> ${s.recipientBefore.toFixed(1)} &rarr; ${s.recipientAfter.toFixed(1)} WLU</span>
            </td>
            <td data-label="Outcome" class="realloc-outcome">
                ${resolved ? '<span class="wl-badge wl-badge--optimal">Overload resolved</span>' : '<span class="wl-badge wl-badge--high">Partial relief</span>'}
            </td>
            <td data-label="Action" class="realloc-action no-print">
                ${s.duty.id ? `<button type="button" class="realloc-apply-btn" data-duty="${escapeDashboardHtml(s.duty.id)}" data-to="${escapeDashboardHtml(s.recipient.id)}" data-title="${escapeDashboardHtml(s.duty.title)}" data-from-name="${escapeDashboardHtml(s.donor.fullName)}" data-to-name="${escapeDashboardHtml(s.recipient.fullName)}"><i class="fas fa-check"></i> Apply</button>` : ''}
            </td>
        </tr>`;
    }).join('');
}

// Apply one suggested transfer: moves the duty in the database
// (move_ancillary_duty in supabase/teacher_requests.sql) and notifies both teachers.
document.addEventListener('click', async (event) => {
    const button = event.target.closest('.realloc-apply-btn');
    if (!button) return;
    const { duty, to, title, fromName, toName } = button.dataset;
    if (!await window.askConfirm(`Move "${title}" from ${fromName} to ${toName}? Both teachers will be notified, and their workload is updated right away.`)) return;
    button.disabled = true;
    button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Applying';
    const { error } = await window.supabaseClient.rpc('move_ancillary_duty', { p_duty_id: duty, p_to_teacher: to, p_note: 'Workload reallocation plan' });
    if (error) {
        button.disabled = false;
        button.innerHTML = '<i class="fas fa-check"></i> Apply';
        const setupMissing = /function .* does not exist|schema cache/i.test(error.message || '');
        await window.showMessage(setupMissing
            ? 'Moving duties is not set up yet. Run supabase/teacher_requests.sql in the Supabase SQL editor.'
            : `The duty could not be moved: ${error.message}`);
        return;
    }
    window.logActivity?.('reallocation.apply', `${title}: ${fromName} to ${toName}`);
    await loadPrincipalDashboardData();
});

document.addEventListener('DOMContentLoaded', () => {
    const printBtn = document.getElementById('btnExportSimulationReport');
    if (!printBtn) return;
    printBtn.addEventListener('click', () => {
        const dateEl = document.getElementById('reallocationPrintDate');
        if (dateEl) dateEl.textContent = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        const yearEl = document.getElementById('reallocationPrintYear');
        if (yearEl && typeof window.currentSchoolYear === 'function') yearEl.textContent = window.currentSchoolYear();
        document.body.classList.add('print-reallocation');
        window.print();
    });
    window.addEventListener('afterprint', () => document.body.classList.remove('print-reallocation'));
});

// Messages the teachers who have no burnout assessment yet. They get it in
// their inbox, sent from the principal's account.
async function sendAssessmentReminder(teachers, button) {
    const plural = `${teachers.length} teacher${teachers.length === 1 ? '' : 's'}`;
    const { data: status } = await window.supabaseClient.rpc('my_assessment_status');
    if (status?.open === false) {
        await window.showMessage('The burnout assessment is closed for this trimester, so teachers cannot answer it yet. The admin can open it.');
        return;
    }
    if (!await window.askConfirm(`Send a message to ${plural} who have not taken the burnout assessment yet?`, { confirmLabel: 'Send reminder' })) return;
    button.disabled = true;
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    const { error } = session
        ? await window.supabaseClient.from('messages').insert(teachers.map((teacher) => ({
            sender_id: session.user.id,
            recipient_id: teacher.id,
            content: '📌 Burnout assessment reminder\nPlease take the burnout risk assessment when you have a few minutes. Open Burnout Assessment from your menu to start.'
        })))
        : { error: { message: 'Please log in again.' } };
    button.disabled = false;
    await window.showMessage(error ? `The reminder was not sent. ${error.message}` : `Reminder sent to ${plural}.`);
}

function renderPulseCompliancePanel(teachers, completedCount, totalRiskSum) {
    const pulsePanel = document.querySelector('.pulse-panel');
    if (!pulsePanel) return;

    const totalFaculty = teachers.length;
    const pendingCount = totalFaculty - completedCount;
    const ratePercent = totalFaculty > 0 ? Math.round((completedCount / totalFaculty) * 100) : 0;
    const avgExhaustion = completedCount > 0 ? Math.round(totalRiskSum / completedCount) : null;

    pulsePanel.innerHTML = `
        <h3 style="color: #059669; margin: 0; font-size: 1.1rem; font-weight: 700;">
            <i class="fas fa-heartbeat"></i> MBI Pulse Response Rate
        </h3>
        
        <div class="pulse-stats" style="display: flex; gap: 1.5rem; margin: 1rem 0;">
            <div class="pulse-stat">
                <span class="pulse-number" style="color: #059669; font-size: 1.8rem; font-weight: 800; display: block;">${completedCount}</span>
                <span class="pulse-label" style="font-size: 0.8rem; color: #64748b; font-weight: 600;">Submitted</span>
                <span class="pulse-detail" style="font-size: 0.75rem; color: #059669; font-weight: 700;">/ ${totalFaculty} (${ratePercent}%)</span>
            </div>
            <div class="pulse-stat">
                <span class="pulse-number" style="color: #dc2626; font-size: 1.8rem; font-weight: 800; display: block;">${pendingCount}</span>
                <span class="pulse-label" style="font-size: 0.8rem; color: #64748b; font-weight: 600;">Pending</span>
                <span class="pulse-detail" style="font-size: 0.75rem; color: #dc2626; font-weight: 700;">(${100 - ratePercent}%)</span>
            </div>
        </div>

        <button type="button" id="sendAssessmentReminder" ${pendingCount ? '' : 'hidden'} style="width: 100%; padding: 0.75rem; background: #0038A8; color: white; border: none; border-radius: 8px; font-weight: 600; font-size: 0.88rem; cursor: pointer; transition: background 0.2s ease;">
            <i class="fas fa-bell"></i> Send Reminder (${pendingCount} Pending)
        </button>

        <div class="pulse-exhaustion" style="margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid #f1f5f9; display: flex; justify-content: space-between; align-items: center; font-size: 0.83rem;">
            <span style="color: #475569;">Average System Exhaustion:</span> 
            <span style="text-align: right;">
                <strong style="color: ${avgExhaustion === null ? '#64748b' : (avgExhaustion > 60 ? '#dc2626' : '#059669')};">${avgExhaustion === null ? 'No assessments yet' : `${avgExhaustion}% ${avgExhaustion > 60 ? '(Elevated)' : '(Optimal)'}`}</strong>
            </span>
        </div>
    `;
    const reminder = document.getElementById('sendAssessmentReminder');
    reminder.addEventListener('click', () => sendAssessmentReminder(teachers.filter((teacher) => !teacher.hasAssessment), reminder));
}

async function renderPrincipalCharts(teachers, metrics) {
    if (typeof Chart === 'undefined') return;

    Chart.defaults.font.family = "'Inter', sans-serif";
    Chart.defaults.color = '#64748b';

    // Doughnut: Faculty Burnout Risk Distribution (Latest assessment per teacher + Unassessed)
    const distCanvas = document.getElementById('distributionChart');
    if (distCanvas) {
        if (distributionChartInstance) distributionChartInstance.destroy();

        let highCount = 0;
        let moderateCount = 0;
        let lowCount = 0;
        let unassessedCount = 0;

        (teachers || []).forEach(t => {
            if (t.burnoutTier === 'high') highCount++;
            else if (t.burnoutTier === 'moderate') moderateCount++;
            else if (t.burnoutTier === 'low') lowCount++;
            else unassessedCount++;
        });

        if (!teachers || teachers.length === 0) {
            distCanvas.parentElement.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:100%; min-height:220px; color:#94a3b8; font-size:0.9rem; font-weight:500;">No data available yet.</div>`;
        } else {
            distributionChartInstance = new Chart(distCanvas.getContext('2d'), {
                type: 'doughnut',
                data: {
                    labels: ['High Risk (≥70)', 'Moderate Risk (40–69)', 'Low Risk (<40)', 'Unassessed'],
                    datasets: [{
                        data: [highCount, moderateCount, lowCount, unassessedCount],
                        backgroundColor: ['#dc2626', '#f59e0b', '#059669', '#94a3b8'],
                        borderWidth: 2,
                        borderColor: '#ffffff'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            labels: { boxWidth: 12, padding: 12 }
                        }
                    }
                }
            });
        }
    }

    // Scatter: Workload vs. Exhaustion
    const scatterCanvas = document.getElementById('workloadChart');
    if (scatterCanvas) {
        if (workloadChartInstance) workloadChartInstance.destroy();

        const scatterPoints = [];
        (teachers || []).forEach(t => {
            if (t.hasAssessment && t.riskIndex != null) {
                scatterPoints.push({
                    x: t.totalLoadHrs || 0,
                    y: t.riskIndex,
                    isHighRisk: t.riskIndex >= 70,
                    name: t.fullName || 'Teacher'
                });
            }
        });

        if (!teachers || teachers.length === 0 || scatterPoints.length === 0) {
            scatterCanvas.parentElement.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:100%; min-height:220px; color:#94a3b8; font-size:0.9rem; font-weight:500;">No data available yet.</div>`;
        } else {
            workloadChartInstance = new Chart(scatterCanvas.getContext('2d'), {
                type: 'scatter',
                data: {
                    datasets: [{
                        label: 'Teachers',
                        data: scatterPoints,
                        backgroundColor: function(context) {
                            return context.raw?.isHighRisk ? '#C8102E' : '#0038A8';
                        },
                        pointRadius: 7,
                        pointHoverRadius: 9
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                label: function(ctx) {
                                    const pt = ctx.raw;
                                    return `${pt.name}: ${pt.x} hrs/wk | Risk Index: ${pt.y}${pt.isHighRisk ? ' (High Risk)' : ''}`;
                                }
                            }
                        }
                    },
                    scales: {
                        y: { title: { display: true, text: 'Burnout Risk Index' }, min: 0, max: 100 },
                        x: { title: { display: true, text: 'Total Workload (Hours / Week)' }, beginAtZero: true }
                    }
                }
            });
        }
    }
}

function renderPrincipalFacultyTable(teachers) {
    const tableBody = document.querySelector('#facultyTableBody');
    if (tableBody) {
        tableBody.innerHTML = '';

        if (teachers.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 1.5rem;">No registered faculty profiles found.</td></tr>`;
        } else {
            teachers.forEach(teacher => {
                // One badge per WLU level from calculateWLUDetails().
                const badge = {
                    OVERLOAD: ['overload', 'Overloaded'],
                    MAXIMIZED: ['high', 'Maximized'],
                    HIGH: ['high', 'High'],
                    OPTIMAL: ['optimal', 'Optimal'],
                    UNDERLOAD: ['underload', 'Underload']
                }[teacher.status] || ['neutral', teacher.status || 'Unknown'];
                const statusBadge = `<span class="wl-badge wl-badge--${badge[0]}">${escapeDashboardHtml(badge[1])}</span>`;

                const row = document.createElement('tr');
                row.innerHTML = `
                    <td>${escapeDashboardHtml(teacher.teacherCode)}</td>
                    <td><span class="admin-teacher-name">${escapeDashboardHtml(teacher.fullName)}</span></td>
                    <td>${escapeDashboardHtml(teacher.department || 'General')}</td>
                    <td><span class="admin-load-value">${teacher.totalJDS} WLU (${teacher.totalLoadHrs}h)</span></td>
                    <td>${statusBadge}</td>
                    <td><a class="action-btn action-btn--simulate" style="text-decoration: none; display: inline-block;" href="workload_report.html?id=${encodeURIComponent(teacher.id)}&code=${encodeURIComponent(teacher.teacher_code || '')}">Review eSF7</a></td>
                `;
                tableBody.appendChild(row);
            });
        }
    }

    const directoryGrid = document.querySelector('.directory-grid');
    if (directoryGrid) {
        directoryGrid.innerHTML = '';

        if (teachers.length === 0) {
            directoryGrid.innerHTML = `<div class="info-box" style="grid-column: 1 / -1; text-align: center; padding: 2rem;">No registered teachers found in database.</div>`;
            return;
        }

        teachers.forEach(teacher => {
            const department = teacher.department || 'Unassigned Level';
            const card = document.createElement('div');
            card.className = 'info-box teacher-card-item';
            card.style.cssText = 'display: flex; flex-direction: column; justify-content: space-between; height: 100%;';
            
            card.innerHTML = `
                <div class="esf-header" style="margin-bottom: 1rem;">
                    <div>
                        <div class="esf-name" style="font-weight: 600; font-size: 1.1rem;">${teacher.fullName}</div>
                        <div class="esf-role" style="color: #64748b; font-size: 0.9rem;">${department}</div>
                        <div style="margin-top: 0.5rem; font-size: 0.85rem;">
                            <strong>Job Demand Score:</strong> ${teacher.totalJDS} WLU
                        </div>
                    </div>
                </div>
                <button class="btn btn-outline" style="width: 100%; margin-top: 1rem;" onclick="window.location.href='../teacher/classprogram.html?teacherId=${teacher.id}'">📄 View Class Program</button>
            `;
            directoryGrid.appendChild(card);
        });
    }
}

function setupDirectorySearch() {
    const searchInput = document.querySelector('.search-bar');
    if (!searchInput) return;

    searchInput.addEventListener('input', (e) => {
        const searchTerm = e.target.value.toLowerCase().trim();
        const cards = document.querySelectorAll('.teacher-card-item');

        cards.forEach(card => {
            const name = card.querySelector('.esf-name')?.innerText.toLowerCase() || '';
            const role = card.querySelector('.esf-role')?.innerText.toLowerCase() || '';

            if (name.includes(searchTerm) || role.includes(searchTerm)) {
                card.style.display = 'flex';
            } else {
                card.style.display = 'none';
            }
        });
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const workloadBtn = document.getElementById('openWorkloadReportBtn');
    if (workloadBtn) {
        workloadBtn.addEventListener('click', () => {
            window.location.href = 'workload_reports_directory.html';
        });
    }

    const burnoutBtn = document.getElementById('openBurnoutReportBtn');
    if (burnoutBtn) {
        burnoutBtn.addEventListener('click', () => {
            window.location.href = 'burnout_reports_directory.html';
        });
    }
});
