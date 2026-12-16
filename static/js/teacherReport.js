// Teacher workload and wellness report. The burnout part is shown only to the
// teacher it belongs to; anyone else sees the workload and a privacy note.

document.addEventListener('DOMContentLoaded', async () => {
    // Setup print handler
    const printBtn = document.getElementById('printReportBtn');
    if (printBtn) {
        printBtn.addEventListener('click', () => {
            window.print();
        });
    }

    // Mobile sidebar drawer handler
    const burgerBtn = document.getElementById('burgerMenuBtn');
    const appShell = document.getElementById('appShell');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (burgerBtn && appShell) {
        burgerBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = appShell.classList.toggle('sidebar-open');
            if (backdrop) backdrop.classList.toggle('active', isOpen);
        });
        if (backdrop) {
            backdrop.addEventListener('click', () => {
                appShell.classList.remove('sidebar-open');
                backdrop.classList.remove('active');
            });
        }
    }

    // Authenticate & fetch user session
    if (!window.supabaseClient) {
        console.error('[TeacherReport] Supabase client not initialized.');
        return;
    }

    const { data: { session }, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (!session || sessionError) {
        console.warn('[TeacherReport] No active session found.');
        return;
    }

    let targetUserId = session.user.id;
    let targetAssessmentId = null;

    const urlParams = new URLSearchParams(window.location.search);
    const queryId = urlParams.get('id');
    const queryTeacherId = urlParams.get('teacher_id') || urlParams.get('teacherId');

    if (queryTeacherId) {
        targetUserId = queryTeacherId;
    } else if (queryId) {
        // Check if queryId is a teacher profile ID or an assessment ID
        try {
            const { data: maybeProfile } = await window.supabaseClient
                .from('profiles')
                .select('id')
                .eq('id', queryId)
                .maybeSingle();

            if (maybeProfile) {
                targetUserId = maybeProfile.id;
            } else {
                targetAssessmentId = queryId;
            }
        } catch (e) {
            targetAssessmentId = queryId;
        }
    }

    try {
        // Fetch User Profile
        const { data: profile, error: profileError } = await window.supabaseClient
            .from('profiles')
            .select('*')
            .eq('id', targetUserId)
            .single();

        if (profileError) {
            console.error('[TeacherReport] Profile fetch error:', profileError.message);
        }

        const isOwnReport = targetUserId === session.user.id;

        // Fetch Burnout Assessments (order by created_at desc)
        let assessmentQuery = window.supabaseClient
            .from('burnout_assessments')
            .select('*')
            .eq('teacher_id', targetUserId);

        if (targetAssessmentId) {
            assessmentQuery = assessmentQuery.eq('id', targetAssessmentId).limit(1);
        } else {
            assessmentQuery = assessmentQuery.order('created_at', { ascending: false });
        }

        const { data: assessments, error: assessError } = isOwnReport ? await assessmentQuery : { data: [], error: null };
        if (assessError) {
            console.error('[TeacherReport] Assessment fetch error:', assessError.message);
        }

        // Only one school year's workload counts: the assessment's own year when one
        // past assessment is opened, otherwise the year in progress.
        const schoolYearOf = (date) => {
            const start = date.getMonth() >= 5 ? date.getFullYear() : date.getFullYear() - 1;
            return `${start}-${start + 1}`;
        };
        const openedAssessment = targetAssessmentId ? assessments?.[0] : null;
        const reportYear = openedAssessment
            ? window.normaliseSchoolYear(openedAssessment.school_year) || schoolYearOf(new Date(openedAssessment.created_at))
            : window.currentSchoolYear();

        // Fetch Teaching Loads & Ancillary Duties
        const [{ data: teachingLoads }, { data: ancillaryDuties }] = await Promise.all([
            window.supabaseClient
                .from('teaching_loads')
                .select('*')
                .eq('teacher_id', targetUserId),
            window.supabaseClient
                .from('ancillary_duties')
                .select('*')
                .eq('teacher_id', targetUserId)
        ]);

        // Resolve Class Program from Supabase profile or localStorage fallback
        let resolvedClassProgram = profile?.class_program || null;
        if (!resolvedClassProgram) {
            try {
                const cached = localStorage.getItem(`kandili_extracted_class_program_${targetUserId}`);
                if (cached) resolvedClassProgram = JSON.parse(cached);
            } catch (e) {
                console.warn('[TeacherReport] Unable to parse cached class_program:', e);
            }
        }

        const enrichedProfile = window.forSchoolYear({
            ...(profile || {}),
            class_program: resolvedClassProgram,
            teaching_loads: teachingLoads || [],
            ancillary_duties: ancillaryDuties || []
        }, reportYear);
        resolvedClassProgram = enrichedProfile.class_program;

        const wsiResult = (typeof calculateWSI === 'function' && resolvedClassProgram)
            ? calculateWSI(resolvedClassProgram) : null;
        const wsiValue = wsiResult && wsiResult.weeklyWSI != null
            ? Math.round(Number(wsiResult.weeklyWSI)) : null;

        // Compute Workload Hours & WLU using unified window.calculateWLUDetails(profile)
        const wlu = (typeof window.calculateWLUDetails === 'function')
            ? window.calculateWLUDetails(enrichedProfile)
            : {
                teachingHours: 0,
                ancillaryHours: 0,
                assignmentHours: 0,
                totalHours: 0,
                totalJDS: 0,
                status: 'UNDERLOAD'
            };

        const teachingHours = Number(wlu.teachingHours || 0);
        const ancillaryHours = Number((wlu.ancillaryHours || 0) + (wlu.assignmentHours || 0));
        const totalWorkloadHours = Number(wlu.totalHours || 0);
        const totalWlu = Number(wlu.totalJDS || 0);

        // A link to one assessment that comes back empty belongs to someone else.
        const showBurnout = isOwnReport && !(targetAssessmentId && !assessments?.length);

        // Classify overall burnout status using unified window.classifyBurnoutStatus(teacher)
        enrichedProfile.burnout_assessments = assessments || [];
        const burnout = (typeof window.classifyBurnoutStatus === 'function')
            ? window.classifyBurnoutStatus(enrichedProfile)
            : {
                hasAssessment: false,
                latestAssessment: null,
                riskIndex: null,
                ee: null,
                dp: null,
                pa: null,
                tier: 'unassessed',
                label: 'UNASSESSED'
            };

        const latestAssessment = burnout.latestAssessment;

        // Helper: Safe DOM text setter
        const setTxt = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = val;
        };

        // Populate Profile, Workload, & Metadata Fields
        // The report identifies the teacher by code only; no name is shown.
        const teacherCode = profile?.teacher_code || '—';
        const escapeReport = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        const subjectLabel = teacherCode !== '—' ? `Teacher <strong>${escapeReport(teacherCode)}</strong>` : 'This teacher';

        const role = profile?.role ? (profile.role.charAt(0).toUpperCase() + profile.role.slice(1)) : 'Teacher';
        const advisoryClass = profile?.advisory_class || resolvedClassProgram?.section || '';
        const positionTitle = advisoryClass ? `${role} / Class Adviser` : role;
        const assignedSection = advisoryClass || (profile?.department ? `${profile.department} Department` : '—');
        const schoolName = profile?.school || profile?.assigned_institution || '—';
        // The cycle is named after the assessment itself (date and school year).
        const assessedOn = latestAssessment?.created_at ? new Date(latestAssessment.created_at) : null;
        const assessmentCycle = burnout.hasAssessment && assessedOn
            ? `SY ${schoolYearOf(assessedOn)} · assessed ${assessedOn.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
            : '—';
        const stamp = (assessedOn || new Date()).toISOString().slice(0, 10).replace(/-/g, '');
        const reportId = teacherCode !== '—' ? `RPT-${teacherCode}-${stamp}` : '—';
        const generatedDate = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        const assessmentDateStr = latestAssessment?.created_at
            ? new Date(latestAssessment.created_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
            : '—';

        const workloadHoursLabel = `${totalWorkloadHours.toFixed(1)} hrs`;
        const wluLabel = `${totalWlu.toFixed(1)} WLU`;

        setTxt('reportTeacherCode', teacherCode);
        setTxt('gridTeacherCode', teacherCode);
        setTxt('reportId', reportId);
        setTxt('reportGeneratedDate', generatedDate);
        setTxt('facultyPosition', positionTitle);
        setTxt('assignedSection', assignedSection);
        setTxt('facultySchool', schoolName);
        setTxt('reportWorkloadYear', `SY ${reportYear}`);
        setTxt('reportWorkloadHours', workloadHoursLabel);
        setTxt('reportWluScore', wluLabel);
        setTxt('reportWsiScore', wsiValue != null ? String(wsiValue) : '—');
        setTxt('assessmentDate', assessmentDateStr);
        setTxt('assessmentCycle', assessmentCycle);

        if (!showBurnout) {
            document.querySelectorAll('[data-burnout-result]').forEach((el) => { el.hidden = true; });
            document.getElementById('burnoutPrivateNotice').hidden = false;
            return;
        }

        // Tier Badge Styling Convention (matching Principal KPI & Burnout Directory)
        const getTierBadgeInfo = (tier) => {
            switch ((tier || '').toLowerCase()) {
                case 'high':
                    return {
                        label: 'HIGH RISK',
                        style: 'background:#ffe4e6; color:#be123c; border:1px solid #fecdd3; padding:0.25rem 0.65rem; border-radius:999px; font-weight:700; font-size:0.75rem;'
                    };
                case 'moderate':
                    return {
                        label: 'MODERATE RISK',
                        style: 'background:#fef3c7; color:#b45309; border:1px solid #fde68a; padding:0.25rem 0.65rem; border-radius:999px; font-weight:700; font-size:0.75rem;'
                    };
                case 'low':
                    return {
                        label: 'LOW RISK',
                        style: 'background:#dcfce7; color:#15803d; border:1px solid #bbf7d0; padding:0.25rem 0.65rem; border-radius:999px; font-weight:700; font-size:0.75rem;'
                    };
                default:
                    return {
                        label: 'UNASSESSED',
                        style: 'background:#f1f5f9; color:#64748b; border:1px solid #cbd5e1; padding:0.25rem 0.65rem; border-radius:999px; font-weight:700; font-size:0.75rem;'
                    };
            }
        };

        const tierInfo = getTierBadgeInfo(burnout.tier);

        // Update Document Header Status Badge
        const statusBadge = document.getElementById('reportStatusBadge');
        if (statusBadge) {
            statusBadge.textContent = tierInfo.label;
            statusBadge.setAttribute('style', tierInfo.style);
        }

        // The summary box takes the colour of the result
        document.getElementById('riskSummaryBox').dataset.tier = burnout.tier;

        // Update Overall Burnout Risk row in MBI Table
        const scoreOverallRisk = document.getElementById('scoreOverallRisk');
        const badgeOverallRisk = document.getElementById('badgeOverallRisk');
        if (scoreOverallRisk) {
            scoreOverallRisk.textContent = burnout.hasAssessment && burnout.riskIndex != null
                ? `${Math.round(Number(burnout.riskIndex))} / 100`
                : '—';
        }
        if (badgeOverallRisk) {
            badgeOverallRisk.textContent = tierInfo.label;
            badgeOverallRisk.setAttribute('style', tierInfo.style);
        }

        if (burnout.hasAssessment && burnout.riskIndex != null) {
            const ee = burnout.ee != null ? burnout.ee : 0;
            const dp = burnout.dp != null ? burnout.dp : 0;
            const pa = burnout.pa != null ? burnout.pa : 0;
            const riskIndex = burnout.riskIndex;

            // Executive Summary Metric Box
            setTxt('mbiOverallScore', riskIndex);
            const mbiDenom = document.getElementById('mbiDenom');
            if (mbiDenom) mbiDenom.style.display = 'inline';

            const overallBar = document.getElementById('overallProgressBar');
            const overallFill = document.getElementById('overallProgressFill');
            if (overallBar) overallBar.style.display = 'block';
            if (overallFill) {
                overallFill.style.width = `${Math.min(100, Math.max(0, riskIndex))}%`;
                overallFill.style.background = burnout.tier === 'high' ? '#be123c' : (burnout.tier === 'moderate' ? '#b45309' : '#15803d');
            }

            // Subscale Numbers
            setTxt('scoreEE', `${ee} / 54`);
            setTxt('scoreDP', `${dp} / 30`);
            setTxt('scorePA', `${pa} / 48`);

            // Subscale Progress Bars
            const setBar = (barId, fillId, score, max, color) => {
                const bar = document.getElementById(barId);
                const fill = document.getElementById(fillId);
                if (bar) bar.style.display = 'block';
                if (fill) {
                    const pct = Math.min(100, Math.max(0, Math.round((score / max) * 100)));
                    fill.style.width = `${pct}%`;
                    fill.style.background = color;
                }
            };
            setBar('barEE', 'fillEE', ee, 54, '#ef4444');
            setBar('barDP', 'fillDP', dp, 30, '#f59e0b');
            setBar('barPA', 'fillPA', pa, 48, '#10b981');

            // Subscale Status Badges
            const statusEE = document.getElementById('statusEE');
            if (statusEE) {
                if (ee >= 27) {
                    statusEE.textContent = 'High Exhaustion';
                    statusEE.className = 'badge-support';
                } else if (ee >= 17) {
                    statusEE.textContent = 'Moderate Strain';
                    statusEE.className = 'badge-mod';
                } else {
                    statusEE.textContent = 'Balanced Energy';
                    statusEE.className = 'badge-good';
                }
            }

            const statusDP = document.getElementById('statusDP');
            if (statusDP) {
                if (dp >= 13) {
                    statusDP.textContent = 'Detachment Warning';
                    statusDP.className = 'badge-support';
                } else if (dp >= 7) {
                    statusDP.textContent = 'Moderate Engagement';
                    statusDP.className = 'badge-mod';
                } else {
                    statusDP.textContent = 'High Engagement';
                    statusDP.className = 'badge-good';
                }
            }

            const statusPA = document.getElementById('statusPA');
            if (statusPA) {
                if (pa >= 32) {
                    statusPA.textContent = 'High Accomplishment';
                    statusPA.className = 'badge-good';
                } else if (pa >= 22) {
                    statusPA.textContent = 'Moderate Accomplishment';
                    statusPA.className = 'badge-mod';
                } else {
                    statusPA.textContent = 'Reduced Efficacy';
                    statusPA.className = 'badge-support';
                }
            }

            // Executive Summary Heading & Text
            const summaryHeading = document.getElementById('summaryHeading');
            const summaryText = document.getElementById('summaryText');
            if (summaryHeading) {
                summaryHeading.textContent = `Overall Burnout Risk: ${tierInfo.label}`;
            }
            if (summaryText) {
                summaryText.innerHTML = `${subjectLabel} recorded an overall burnout classification of <strong>${tierInfo.label}</strong> (Risk Index: <strong>${riskIndex}/100</strong>) on <strong>${assessmentDateStr}</strong>, with Personal Accomplishment at <strong>${pa}/48</strong>. Calculated weekly workload: <strong>${workloadHoursLabel} (${wluLabel})</strong> (Teaching: ${teachingHours.toFixed(1)}h, Ancillary: ${ancillaryHours.toFixed(1)}h).`;
            }

            // Formula Breakdown Notes
            // The same weights as the assessment page (teacherAssessment.js).
            const part = (id, percent, weight, working) => setTxt(id, `${working} = ${percent.toFixed(1)}%, adds ${(weight * percent).toFixed(2)} points`);
            part('formulaEEText', (ee / 54) * 100, 0.50, `${ee} ÷ 54`);
            part('formulaDPText', (dp / 30) * 100, 0.30, `${dp} ÷ 30`);
            part('formulaPAText', ((48 - pa) / 48) * 100, 0.20, `(48 − ${pa}) ÷ 48`);
            setTxt('formulaAncillaryText', `${workloadHoursLabel} / ${wluLabel} (Teaching: ${teachingHours.toFixed(1)}h, Ancillary: ${ancillaryHours.toFixed(1)}h)`);
            setTxt('formulaCompositeText', `${Math.round(Number(burnout.riskIndex))} / 100 (${tierInfo.label})`);

        } else {
            // Honest Empty State: Unassessed (No burnout assessment on file)
            setTxt('mbiOverallScore', '—');
            const mbiDenom = document.getElementById('mbiDenom');
            if (mbiDenom) mbiDenom.style.display = 'none';

            const overallBar = document.getElementById('overallProgressBar');
            if (overallBar) overallBar.style.display = 'none';

            setTxt('scoreEE', '—');
            setTxt('scoreDP', '—');
            setTxt('scorePA', '—');

            ['barEE', 'barDP', 'barPA'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.style.display = 'none';
            });

            ['statusEE', 'statusDP', 'statusPA'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.textContent = '—';
            });

            const summaryHeading = document.getElementById('summaryHeading');
            const summaryText = document.getElementById('summaryText');
            if (summaryHeading) summaryHeading.textContent = 'Overall Burnout Risk: UNASSESSED';
            if (summaryText) {
                summaryText.innerHTML = `Unassessed — no burnout assessment on file for ${teacherCode !== '—' ? `teacher <strong>${escapeReport(teacherCode)}</strong>` : 'this teacher'}. Complete the MBI-ES assessment to generate diagnostic risk metrics. Current calculated workload: <strong>${workloadHoursLabel} (${wluLabel})</strong>.`;
            }

            setTxt('formulaEEText', '—');
            setTxt('formulaAncillaryText', `${workloadHoursLabel} / ${wluLabel}`);
            setTxt('formulaDPText', '—');
            setTxt('formulaPAText', '—');
            setTxt('formulaCompositeText', 'Unassessed — no burnout assessment on file');
        }
    } catch (err) {
        console.error('[TeacherReport] Error loading teacher audit report:', err);
    }
});
