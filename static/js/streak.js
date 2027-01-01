/* Daily Spending Streak — saves data to the Spendly API. */
(function () {
    'use strict';

    var MAX_AMOUNT = 100000000;
    var MAX_LIMIT = 10000000;
    var MILESTONES = [3, 7, 14, 30, 60, 100];
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    var ACHIEVEMENTS = [
        { id: 'a3', emoji: '\uD83C\uDF31', title: 'First 3 Days', req: 3, tone: 'green', desc: 'Stay within your daily budget for 3 days in a row.' },
        { id: 'a7', emoji: '\uD83D\uDD25', title: '7-Day Warrior', req: 7, tone: 'amber', desc: 'Complete one full week of staying within budget.' },
        { id: 'a14', emoji: '\uD83D\uDC8E', title: '14-Day Diamond', req: 14, tone: 'blue', desc: 'Two weeks of steady, mindful spending.' },
        { id: 'a30', emoji: '\uD83D\uDC51', title: '30-Day Legend', req: 30, tone: 'violet', desc: 'A full month of smart money choices.' },
        { id: 'a60', emoji: '\uD83C\uDFC6', title: '60-Day Master', req: 60, tone: 'red', desc: 'Two months of strong spending discipline.' },
        { id: 'a100', emoji: '\uD83D\uDE80', title: '100-Day Champion', req: 100, tone: 'amber', desc: '100 days within budget. An incredible run.' }
    ];

    var state = { limit: 500, days: {}, bestStreak: 0, seenBadges: [], seeded: true };
    var lastData = null;
    var calMonth = null;
    var pendingDate = null;
    var lastFocus = null;
    var newBadges = {};

    /* ---------------- helpers ---------------- */

    function $(sel, root) { return (root || document).querySelector(sel); }
    function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    function fromIso(s) { var p = String(s).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
    function todayIso() { return window.SPENDLY_TODAY || iso(new Date()); }
    function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
    function dayNum(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
    function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
    function monthStart(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
    function isIsoKey(k) { return /^\d{4}-\d{2}-\d{2}$/.test(k) && !isNaN(fromIso(k).getTime()); }

    function prettyDate(v) {
        var d = typeof v === 'string' ? fromIso(v) : v;
        return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
    }

    function fullDate(v) {
        var d = typeof v === 'string' ? fromIso(v) : v;
        return DAYS_FULL[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    }

    function money(v) {
        var n = Number(v);
        if (!isFinite(n)) n = 0;
        var hasDecimals = Math.abs(n - Math.round(n)) > 0.004;
        return '\u20B9' + n.toLocaleString('en-IN', { maximumFractionDigits: hasDecimals ? 2 : 0 });
    }

    function numText(v) {
        var n = Number(v) || 0;
        return n % 1 === 0 ? String(n) : String(Math.round(n * 100) / 100);
    }

    function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

    function refreshIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    function showError(sel, msg) {
        var el = $(sel);
        if (!el) return;
        el.innerHTML = '<i data-lucide="circle-alert"></i><span>' + esc(msg) + '</span>';
        el.hidden = false;
        refreshIcons();
    }

    function hideError(sel) {
        var el = $(sel);
        if (el) el.hidden = true;
    }

    function toast(message, type) {
        type = type || 'info';
        var wrap = $('#ds-toasts');
        if (!wrap) return;
        var el = document.createElement('div');
        el.className = 'np-toast np-toast-' + type;
        var icon = type === 'success' ? 'circle-check' : (type === 'error' ? 'circle-alert' : (type === 'warning' ? 'triangle-alert' : 'info'));
        el.innerHTML = '<span class="np-toast-icon"><i data-lucide="' + icon + '"></i></span><p>' + esc(message) + '</p><button type="button" class="np-toast-close" aria-label="Dismiss"><i data-lucide="x"></i></button>';
        wrap.appendChild(el);
        refreshIcons();
        var remove = function () {
            if (!el.parentNode) return;
            el.classList.add('is-leaving');
            setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
        };
        el.querySelector('.np-toast-close').addEventListener('click', remove);
        setTimeout(remove, 4200);
    }

    /* ---------------- API sync ---------------- */

    function saveState() { /* Streak data is saved on the server through the API. */ }

    function rowToLocal(row) {
        return {
            status: row.status,
            spent: Spendly.paiseToRupees(row.spent_paise),
            essential: Spendly.paiseToRupees(row.essential_paise),
            limit: Spendly.paiseToRupees(row.limit_paise_snapshot),
            note: row.note || '',
            checkedAt: Date.parse(row.checked_at) || Date.now()
        };
    }

    function monthKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }

    function dataFromSummary(summary) {
        state.limit = Spendly.paiseToRupees(summary.daily_limit_paise);
        state.bestStreak = summary.best_streak || 0;
        state.seenBadges = (summary.achievements || []).filter(function (a) { return a.seen; }).map(function (a) { return a.id; });
        var tKey = summary.today;
        (summary.weekly && summary.weekly.days ? summary.weekly.days : []).forEach(function (w) {
            if (w.row) state.days[w.date] = rowToLocal(w.row);
            else delete state.days[w.date];
        });
        var week = (summary.weekly && summary.weekly.days ? summary.weekly.days : []).map(function (w) {
            return {
                key: w.date,
                date: fromIso(w.date),
                row: w.row ? rowToLocal(w.row) : null,
                spent: Spendly.paiseToRupees(w.spent_paise),
                isToday: !!w.is_today,
                milestone: w.milestone || 0
            };
        });
        lastData = {
            limit: state.limit,
            totalSuccess: summary.total_success,
            totalFailed: summary.total_failed,
            totalSpent: Spendly.paiseToRupees(summary.total_spent_paise),
            streak: summary.streak,
            longest: summary.longest_streak,
            best: summary.best_streak,
            milestoneDates: summary.milestone_dates || {},
            todayKey: tKey,
            todayRow: summary.today_checkin ? rowToLocal(summary.today_checkin) : null,
            todaySpent: Spendly.paiseToRupees(summary.today_spent_paise),
            todayEssential: Spendly.paiseToRupees(summary.today_essential_paise),
            remaining: Spendly.paiseToRupees(summary.remaining_paise),
            pct: summary.pct_used,
            week: week,
            wSuccess: summary.weekly.success_days,
            wFailed: summary.weekly.failed_days,
            wConfirmed: summary.weekly.confirmed_days,
            wMax: Spendly.paiseToRupees(summary.weekly.max_spent_paise),
            avg: Spendly.paiseToRupees(summary.weekly.avg_spent_paise),
            adherence: summary.weekly.adherence_pct
        };
        return lastData;
    }

    function loadCalendarMonth(monthDate) {
        return Spendly.get('/api/v1/streak/calendar?month=' + monthKey(monthDate)).then(function (body) {
            (body.days || []).forEach(function (d) {
                if (d.checkin) state.days[d.date] = rowToLocal(d.checkin);
                else delete state.days[d.date];
            });
            return body;
        });
    }

    function refreshData() {
        var month = calMonth || monthStart(fromIso(todayIso()));
        return Promise.all([
            Spendly.get('/api/v1/streak/summary'),
            loadCalendarMonth(month)
        ]).then(function (results) {
            calMonth = month;
            dataFromSummary(results[0]);
            renderAll();
            return results[0];
        });
    }

    function showLoginRequired() {
        var loading = $('#ds-loading');
        var main = $('#ds-main');
        var content = $('.ds-content') || $('.np-content');
        if (loading) loading.hidden = true;
        if (main) main.hidden = true;
        if (content) {
            content.innerHTML = Spendly.loginCard('Sign in to track your Daily Streak', 'Your daily limit, check-ins and achievements are saved to your Spendly account.');
        }
        refreshIcons();
    }

    /* ---------------- streak logic ---------------- */

    function computeData() {
        if (lastData) return lastData;
        return computeLocalData();
    }

    function computeLocalData() {
        var limit = state.limit;
        var keys = Object.keys(state.days).filter(isIsoKey).sort();
        var totalSuccess = 0, totalFailed = 0, totalSpent = 0;
        var longest = 0, run = 0, prevKey = null;
        var milestoneDates = {};

        keys.forEach(function (key) {
            var row = state.days[key];
            var ok = row && row.status === 'success';
            if (ok) {
                totalSuccess++;
                var consecutive = false;
                if (prevKey) consecutive = iso(addDays(fromIso(prevKey), 1)) === key;
                run = consecutive ? run + 1 : 1;
                if (MILESTONES.indexOf(run) !== -1) milestoneDates[key] = run;
                if (run > longest) longest = run;
            } else {
                totalFailed++;
                run = 0;
            }
            if (row) totalSpent += Number(row.spent) || 0;
            prevKey = key;
        });

        var best = Math.max(longest, Number(state.bestStreak) || 0);

        /* Current streak: consecutive successful confirmed days ending today
           (or yesterday when today is not confirmed yet). */
        var today = fromIso(todayIso());
        var tKey = todayIso();
        var cursor = today;
        if (!state.days[tKey]) cursor = addDays(today, -1);
        var streak = 0, guard = 0;
        while (guard < 4000) {
            var r = state.days[iso(cursor)];
            if (!r || r.status !== 'success') break;
            streak++;
            cursor = addDays(cursor, -1);
            guard++;
        }

        var todayRow = state.days[tKey] || null;
        var todaySpent = todayRow ? Number(todayRow.spent) || 0 : 0;
        var todayEssential = todayRow ? Number(todayRow.essential) || 0 : 0;
        var remaining = limit - todaySpent;
        var pct = limit > 0 ? todaySpent / limit * 100 : 0;

        /* Last 7 days ending today, for weekly performance. */
        var week = [];
        var wSuccess = 0, wFailed = 0, wConfirmed = 0, wTotal = 0, wMax = 0;
        for (var i = 6; i >= 0; i--) {
            var d = addDays(today, -i);
            var k = iso(d);
            var wr = state.days[k] || null;
            var wSpent = wr ? Number(wr.spent) || 0 : 0;
            if (wr) {
                wConfirmed++;
                wTotal += wSpent;
                if (wr.status === 'success') wSuccess++;
                else wFailed++;
                if (wSpent > wMax) wMax = wSpent;
            }
            week.push({ key: k, date: d, row: wr, spent: wSpent, isToday: k === tKey, milestone: milestoneDates[k] || 0 });
        }
        var avg = wConfirmed > 0 ? wTotal / wConfirmed : 0;
        var adherence = wConfirmed > 0 ? Math.round(wSuccess / wConfirmed * 100) : null;

        return {
            limit: limit,
            totalSuccess: totalSuccess, totalFailed: totalFailed, totalSpent: totalSpent,
            streak: streak, longest: longest, best: best,
            milestoneDates: milestoneDates,
            todayKey: tKey, todayRow: todayRow, todaySpent: todaySpent, todayEssential: todayEssential,
            remaining: remaining, pct: pct,
            week: week, wSuccess: wSuccess, wFailed: wFailed, wConfirmed: wConfirmed, wMax: wMax,
            avg: avg, adherence: adherence
        };
    }

    function getMotivation(streak) {
        if (streak >= 100) return '100 days! You are a true spending champion.';
        if (streak >= 60) return '60 days strong. Your discipline is inspiring!';
        if (streak >= 30) return "You're officially a money master!";
        if (streak >= 14) return 'Consistency looks good on you!';
        if (streak >= 7) return 'One week of financial discipline!';
        if (streak >= 3) return "You're building momentum!";
        if (streak >= 1) return 'Every journey starts with one step!';
        return 'Every journey starts with one step. Check in today to begin!';
    }

    function getSubtitle(data) {
        var s = data.streak;
        if (data.todayRow && data.todayRow.status === 'failed' && s === 0) {
            return 'Today went over budget. Leave it behind and start a fresh streak tomorrow.';
        }
        if (s >= 100) return 'You are on a ' + s + '-day streak. You are in a league of your own.';
        if (s >= 60) return 'You are on a ' + s + '-day streak. Two months of smart spending and still going.';
        if (s >= 30) return 'You are on a ' + s + '-day streak. A full month within budget.';
        if (s >= 14) return 'You are on a ' + s + '-day streak. Two weeks of steady habits.';
        if (s >= 7) return 'You are on a ' + s + '-day streak. One full week within budget.';
        if (s >= 2) return 'You are on a ' + s + '-day streak. Keep the momentum going today.';
        if (s === 1) return 'You are on a 1-day streak. One more good day keeps it alive.';
        if (data.todayRow && data.todayRow.status === 'success') {
            return 'Today is checked in. Come back tomorrow to start your streak count.';
        }
        return data.best > 0
            ? 'Your best streak is ' + plural(data.best, 'day') + '. Check in today to start a new one.'
            : 'No active streak yet. One check-in today is all it takes to begin.';
    }

    /* ---------------- rendering ---------------- */

    function statCard(icon, label, value, note, tone) {
        return '<article class="np-card np-stat-card np-tone-' + (tone || 'amber') + '">' +
            '<span class="np-stat-icon"><i data-lucide="' + icon + '"></i></span>' +
            '<span class="np-stat-label">' + esc(label) + '</span>' +
            '<strong class="np-stat-value">' + esc(value) + '</strong>' +
            '<span class="np-stat-note">' + esc(note) + '</span></article>';
    }

    function renderHero(data) {
        var wrap = $('#ds-overview');
        if (!wrap) return;
        var hasToday = !!data.todayRow;
        var streak = data.todayRow && data.todayRow.status === 'failed' ? 0 : data.streak;
        wrap.innerHTML = '<article class="np-card ds-hero-card">' +
            '<div class="ds-hero-copy">' +
            '<span class="np-eyebrow"><i data-lucide="flame"></i> Daily Spending Streak</span>' +
            '<h1 class="np-title">You&rsquo;re building better money habits!</h1>' +
            '<p class="np-subtitle">' + esc(getSubtitle(data)) + '</p>' +
            '<div class="ds-hero-actions">' +
            '<button type="button" class="btn-primary np-btn" id="ds-hero-checkin"><i data-lucide="' + (hasToday ? 'pencil' : 'calendar-check') + '"></i> ' + (hasToday ? "Edit today's check-in" : 'Daily Check-in') + '</button>' +
            '<button type="button" class="np-btn-quiet" id="ds-hero-budget"><i data-lucide="pencil"></i> Edit Budget</button>' +
            '</div>' +
            '</div>' +
            '<div class="ds-hero-side" aria-label="Current streak motivation">' +
            '<span class="ds-flame-wrap" aria-hidden="true"><i data-lucide="flame"></i></span>' +
            '<div class="ds-hero-count"><strong>' + streak + '</strong><span>day streak</span></div>' +
            '<p class="ds-hero-msg">' + esc(getMotivation(data.streak)) + '</p>' +
            '</div>' +
            '</article>';
    }

    function renderStats(data) {
        var wrap = $('#ds-stats');
        if (!wrap) return;
        var streakNote;
        if (!data.todayRow) streakNote = 'Check in today to keep it going.';
        else if (data.todayRow.status === 'success') streakNote = "Today's check-in is counted.";
        else streakNote = "Today's check-in went over budget.";
        wrap.innerHTML = [
            statCard('flame', 'Current Streak \uD83D\uDD25', plural(data.streak, 'day'), streakNote, 'amber'),
            statCard('trophy', 'Longest Streak \uD83C\uDFC6', plural(data.best, 'day'), 'Your personal best so far.', 'violet'),
            statCard('calendar-check', 'Total Successful Days', String(data.totalSuccess), 'Confirmed days within budget.', 'green'),
            statCard('wallet', 'Daily Spending Limit', money(data.limit), data.todayRow ? 'Today: ' + money(data.todaySpent) + ' spent' : 'Spending limit for each day.', 'blue')
        ].join('');
    }

    function renderBudget(data) {
        var wrap = $('#ds-budget');
        if (!wrap) return;
        var limit = data.limit;
        var spent = data.todaySpent;
        var remaining = data.remaining;
        var pct = data.pct;
        var barPct = Math.min(100, Math.max(0, pct));
        var barCls, statusTone, statusIcon, statusText;
        if (remaining < 0) {
            barCls = 'np-bar-red';
            statusTone = 'ds-status-red';
            statusIcon = 'circle-alert';
            statusText = 'You went over today\'s budget by ' + money(-remaining) + '. Try a lighter day tomorrow.';
        } else if (pct >= 75) {
            barCls = 'np-bar-amber';
            statusTone = 'ds-status-amber';
            statusIcon = 'triangle-alert';
            statusText = 'Careful. You have used ' + Math.round(pct) + '% of today\'s budget. ' + money(remaining) + ' left.';
        } else {
            barCls = 'np-bar-green';
            statusTone = 'ds-status-green';
            statusIcon = 'circle-check';
            statusText = 'You are within budget. ' + money(remaining) + ' left for today.';
        }
        var spentTone = remaining < 0 ? 'red' : (pct >= 75 ? 'amber' : 'green');

        var pills = '';
        if (data.todayRow) {
            if (data.todayRow.status === 'success') pills += '<span class="np-pill np-pill-green"><i data-lucide="circle-check"></i> Checked in</span>';
            else pills += '<span class="np-pill np-pill-red"><i data-lucide="circle-x"></i> Over budget</span>';
        } else {
            pills += '<span class="np-pill np-pill-grey"><i data-lucide="clock"></i> Not checked in yet</span>';
        }
        if (data.milestoneDates[data.todayKey]) pills += '<span class="np-pill np-pill-amber"><i data-lucide="star"></i> Milestone day</span>';

        var remainTile;
        if (remaining < 0) {
            remainTile = '<div class="ds-money-tile np-tone-red"><span>Over budget</span><strong>' + money(-remaining) + '</strong><em>over the daily limit</em></div>';
        } else {
            remainTile = '<div class="ds-money-tile np-tone-' + (pct >= 75 ? 'amber' : 'green') + '"><span>Remaining budget</span><strong>' + money(remaining) + '</strong><em>' + Math.round(Math.max(0, 100 - pct)) + '% of budget left</em></div>';
        }

        var essentialNote = data.todayEssential > 0
            ? '<p class="ds-essentials-note"><i data-lucide="shield-check"></i><span>' + money(data.todayEssential) + ' of essential expenses today (rent, medicine, education) are not counted toward your limit.</span></p>'
            : '';

        wrap.innerHTML = '<article class="np-card ds-budget-card">' +
            '<div class="ds-budget-head">' +
            '<div>' +
            '<h2 class="np-card-title">Daily spending goal</h2>' +
            '<p class="np-card-sub">Eligible spending only. Essentials like rent, medicine and education never count toward this limit.</p>' +
            '</div>' +
            '<div class="ds-budget-head-right">' + pills +
            '<button type="button" class="np-btn-quiet" id="ds-edit-budget"><i data-lucide="pencil"></i> Edit Budget</button>' +
            '</div>' +
            '</div>' +
            '<div class="ds-money-grid">' +
            '<div class="ds-money-tile np-tone-amber"><span>Daily budget</span><strong>' + money(limit) + '</strong><em>your daily spending limit</em></div>' +
            '<div class="ds-money-tile np-tone-' + spentTone + '"><span>Today\'s spending</span><strong>' + money(spent) + '</strong><em>' + (data.todayRow ? 'recorded in your check-in' : 'no check-in yet today') + '</em></div>' +
            remainTile +
            '</div>' +
            '<div class="ds-progress-wrap">' +
            '<div class="ds-progress-top"><span>Budget consumed</span><strong>' + Math.round(pct) + '%</strong></div>' +
            '<div class="np-bar np-bar-lg" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(Math.min(100, pct)) + '" aria-label="Daily budget used"><div class="np-bar-fill ' + barCls + '" style="width:' + barPct.toFixed(1) + '%"></div></div>' +
            '<p class="ds-status-note ' + statusTone + '"><i data-lucide="' + statusIcon + '"></i><span>' + esc(statusText) + '</span></p>' +
            essentialNote +
            '</div>' +
            '<div class="ds-budget-actions">' +
            '<button type="button" class="btn-primary np-btn" id="ds-open-checkin"><i data-lucide="' + (data.todayRow ? 'pencil' : 'calendar-check') + '"></i> ' + (data.todayRow ? "Edit Today's Check-in" : 'Daily Check-in') + '</button>' +
            '</div>' +
            '</article>';
    }

    function calendarStatusText(row, milestone, key, tKey) {
        if (row) {
            if (milestone) return 'Milestone day, ' + milestone + '-day streak';
            return row.status === 'success' ? 'Within budget' : 'Over budget';
        }
        if (key > tKey) return 'Upcoming day';
        return key === tKey ? 'Today, not checked in' : 'Unconfirmed';
    }

    function renderCalendar(data) {
        var wrap = $('#ds-calendar');
        if (!wrap) return;
        var today = new Date();
        var tKey = todayIso();
        if (!calMonth) calMonth = monthStart(today);
        var year = calMonth.getFullYear();
        var month = calMonth.getMonth();
        var label = MONTHS[month] + ' ' + year;
        var firstDay = new Date(year, month, 1);
        var offset = (firstDay.getDay() + 6) % 7;
        var daysInMonth = new Date(year, month + 1, 0).getDate();

        var cells = '';
        for (var b = 0; b < offset; b++) cells += '<span class="np-cal-blank" aria-hidden="true"></span>';

        var mSuccess = 0, mFailed = 0, mMilestones = 0;
        for (var day = 1; day <= daysInMonth; day++) {
            var d = new Date(year, month, day);
            var key = iso(d);
            var row = state.days[key] || null;
            var milestone = data.milestoneDates[key] || 0;
            var cls = 'np-cal-cell';
            if (row) {
                cls += row.status === 'success' ? ' np-cal-success' : ' np-cal-failed';
                if (row.status === 'success') mSuccess++; else mFailed++;
            } else {
                cls += ' np-cal-upcoming ds-cal-unconfirmed';
            }
            if (milestone) { cls += ' ds-cal-milestone'; mMilestones++; }
            if (key === tKey) cls += ' is-today';

            var aria = prettyDate(d) + ', ' + calendarStatusText(row, milestone, key, tKey) + (key === tKey ? ', today' : '');
            cells += '<button type="button" class="' + cls + '" data-ds-date="' + key + '" aria-label="' + esc(aria) + '">' +
                '<span class="np-cal-num">' + day + '</span>' +
                (milestone ? '<span class="ds-cal-star" aria-hidden="true">\u2605</span>' : '') +
                (row ? '<span class="np-cal-dot" aria-hidden="true"></span>' : '') +
                '</button>';
        }
        var total = offset + daysInMonth;
        var tail = (7 - (total % 7)) % 7;
        for (var t = 0; t < tail; t++) cells += '<span class="np-cal-blank" aria-hidden="true"></span>';

        var weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(function (w) {
            return '<div class="np-cal-wd">' + w + '</div>';
        }).join('');

        var summary = '';
        if (mSuccess === 0 && mFailed === 0) {
            summary = '<span class="np-pill np-pill-grey">No check-ins this month yet</span>';
        } else {
            summary = '<span class="np-pill np-pill-green">' + mSuccess + ' within budget</span>' +
                '<span class="np-pill np-pill-red">' + mFailed + ' over budget</span>';
        }
        if (mMilestones > 0) summary += '<span class="np-pill np-pill-amber">' + plural(mMilestones, 'milestone day') + '</span>';

        wrap.innerHTML = '<div class="np-card np-cal-card">' +
            '<div class="np-cal-head">' +
            '<div><h2 class="np-card-title">Streak calendar</h2><p class="np-card-sub">Click any date to see spending details or edit a check-in.</p></div>' +
            '<div class="np-cal-controls">' +
            '<button type="button" class="np-icon-btn" data-ds-cal-nav="-1" aria-label="Previous month"><i data-lucide="chevron-left"></i></button>' +
            '<span class="np-cal-month" aria-live="polite">' + label + '</span>' +
            '<button type="button" class="np-icon-btn" data-ds-cal-nav="1" aria-label="Next month"><i data-lucide="chevron-right"></i></button>' +
            '<button type="button" class="np-icon-btn np-icon-btn-wide" data-ds-cal-today>Today</button>' +
            '</div>' +
            '</div>' +
            '<div class="ds-cal-summary">' + summary + '</div>' +
            '<div class="np-cal-legend">' +
            '<span><i class="np-legend-dot np-legend-success"></i>Successful</span>' +
            '<span><i class="np-legend-dot np-legend-failed"></i>Unsuccessful</span>' +
            '<span><i class="np-legend-dot ds-legend-milestone"></i>Milestone day</span>' +
            '<span><i class="np-legend-dot ds-legend-unconfirmed"></i>Unconfirmed</span>' +
            '</div>' +
            '<div class="np-cal-grid" role="grid" aria-label="Streak calendar for ' + label + '">' + weekdays + cells + '</div>' +
            '<div class="np-empty-note"><i data-lucide="info"></i><span>Unconfirmed days stay grey. They never break your streak. Essentials like rent, medicine and education never count toward your limit.</span></div>' +
            '</div>';
    }

    function renderWeekly(data) {
        var wrap = $('#ds-weekly');
        if (!wrap) return;
        var limit = data.limit;
        var scale = Math.max(limit, data.wMax, 1) * 1.12;
        var lineBottom = clamp(limit / scale * 100, 0, 100);

        var bars = data.week.map(function (w) {
            var pct, cls;
            if (w.row) {
                cls = w.row.status === 'success' ? 'ds-fill-success' : 'ds-fill-failed';
                pct = w.spent > 0 ? Math.max(2, w.spent / scale * 100) : 0;
            } else {
                cls = 'ds-fill-none';
                pct = 4;
            }
            var status = w.row ? (w.row.status === 'success' ? 'within budget' : 'over budget') : 'not checked in';
            var tip = DAYS_SHORT[w.date.getDay()] + ' ' + prettyDate(w.date) + ' \u00B7 ' + (w.row ? money(w.spent) + ' \u00B7 ' + status : status);
            return '<div class="ds-week-col" title="' + esc(tip) + '">' +
                '<div class="ds-week-track"><div class="ds-week-fill ' + cls + '" style="height:' + Math.min(100, pct).toFixed(1) + '%"></div></div>' +
                '</div>';
        }).join('');

        var labels = data.week.map(function (w) {
            var amtCls = w.row ? (w.row.status === 'success' ? ' is-ok' : ' is-over') : '';
            return '<div title="' + esc(prettyDate(w.date) + ' \u00B7 ' + (w.row ? money(w.spent) : 'Not checked in')) + '">' +
                '<span class="ds-week-day">' + DAYS_SHORT[w.date.getDay()] + ' ' + w.date.getDate() + '</span>' +
                '<span class="ds-week-amt' + amtCls + '">' + (w.row ? money(w.spent) : '\u2014') + '</span>' +
                '</div>';
        }).join('');

        var pill;
        if (data.adherence === null) pill = '<span class="np-pill np-pill-grey">No check-ins yet</span>';
        else if (data.adherence >= 80) pill = '<span class="np-pill np-pill-green">' + data.adherence + '% budget adherence</span>';
        else if (data.adherence >= 50) pill = '<span class="np-pill np-pill-amber">' + data.adherence + '% budget adherence</span>';
        else pill = '<span class="np-pill np-pill-red">' + data.adherence + '% budget adherence</span>';

        wrap.innerHTML = '<article class="np-card ds-week-card">' +
            '<div class="ds-card-head">' +
            '<div><h2 class="np-card-title">Weekly performance</h2><p class="np-card-sub">Your eligible spending over the last 7 days.</p></div>' +
            pill +
            '</div>' +
            '<div class="ds-week-plot">' +
            '<div class="ds-week-line" style="bottom:' + lineBottom.toFixed(1) + '%"><span>Daily limit ' + esc(money(limit)) + '</span></div>' +
            '<div class="ds-week-bars">' + bars + '</div>' +
            '</div>' +
            '<div class="ds-week-labels" aria-hidden="true">' + labels + '</div>' +
            '<div class="np-chart-legend">' +
            '<span><i class="np-legend-dot ds-legend-ok"></i>Within budget</span>' +
            '<span><i class="np-legend-dot ds-legend-over"></i>Over budget</span>' +
            '<span><i class="np-legend-dot ds-legend-none"></i>Not checked in</span>' +
            '</div>' +
            '<div class="np-mini-grid ds-week-stats">' +
            '<div class="np-mini"><span>Successful days</span><strong>' + data.wSuccess + '</strong></div>' +
            '<div class="np-mini"><span>Unsuccessful days</span><strong>' + data.wFailed + '</strong></div>' +
            '<div class="np-mini"><span>Average daily spending</span><strong>' + money(data.avg) + '<em> / day</em></strong></div>' +
            '<div class="np-mini"><span>Budget adherence</span><strong>' + (data.adherence === null ? '\u2014' : data.adherence + '%') + '</strong></div>' +
            '</div>' +
            '</article>';
    }

    function renderMilestones(data) {
        var wrap = $('#ds-milestones');
        if (!wrap) return;
        var best = data.best;
        var cur = data.streak;
        var next = null;
        for (var i = 0; i < MILESTONES.length; i++) {
            if (MILESTONES[i] > best) { next = MILESTONES[i]; break; }
        }

        var nodes = MILESTONES.map(function (m) {
            var done = best >= m;
            var isNext = !done && m === next;
            var cls = 'ds-ms-node' + (done ? ' is-done' : (isNext ? ' is-next' : ' is-locked'));
            var icon = done ? 'check' : (isNext ? 'flame' : 'lock');
            var sub = done ? 'Completed' : (isNext ? 'Next goal' : 'Locked');
            return '<div class="' + cls + '">' +
                '<span class="ds-ms-dot"><i data-lucide="' + icon + '"></i></span>' +
                '<span class="ds-ms-label">' + m + ' Days</span>' +
                '<span class="ds-ms-sub">' + sub + '</span>' +
                '</div>';
        }).join('');

        var nextHtml, headPill;
        if (next) {
            var left = Math.max(0, next - cur);
            var pctNext = clamp(Math.round(cur / next * 100), 0, 100);
            headPill = '<span class="np-pill np-pill-amber">Next: ' + next + ' days</span>';
            nextHtml = '<div class="ds-next-ms">' +
                '<div class="ds-next-top"><span>Progress to ' + next + '-day milestone</span><strong>' + Math.min(cur, next) + ' / ' + next + ' days</strong></div>' +
                '<div class="np-bar np-bar-lg"><div class="np-bar-fill np-bar-amber" style="width:' + pctNext + '%"></div></div>' +
                '<p class="ds-next-note">' + (left > 0 ? plural(left, 'more successful day') + ' to reach ' + next + ' days. Your current streak is ' + plural(cur, 'day') + '.' : 'One more successful day reaches ' + next + ' days!') + '</p>' +
                '</div>';
        } else {
            headPill = '<span class="np-pill np-pill-green">All milestones complete</span>';
            nextHtml = '<div class="ds-next-ms">' +
                '<div class="ds-next-top"><span>Every milestone is complete</span><strong>' + best + ' days best</strong></div>' +
                '<div class="np-bar np-bar-lg"><div class="np-bar-fill np-bar-green" style="width:100%"></div></div>' +
                '<p class="ds-next-note">You reached all six milestones. Keep going and protect your streak.</p>' +
                '</div>';
        }

        wrap.innerHTML = '<article class="np-card ds-ms-card">' +
            '<div class="ds-card-head">' +
            '<div><h2 class="np-card-title">Streak milestones</h2><p class="np-card-sub">Reach each milestone with consecutive days within budget.</p></div>' +
            headPill +
            '</div>' +
            '<div class="ds-ms-scroll"><div class="ds-ms-track">' + nodes + '</div></div>' +
            nextHtml +
            '</article>';
    }

    function renderAchievements(data) {
        var wrap = $('#ds-achievements');
        if (!wrap) return;
        var best = data.best;
        var unlockedCount = 0;
        var cards = ACHIEVEMENTS.map(function (a) {
            var ok = best >= a.req;
            if (ok) unlockedCount++;
            var isNew = !!newBadges[a.id];
            var shown = Math.min(best, a.req);
            var w = clamp(Math.round(best / a.req * 100), 0, 100);
            return '<article class="np-card ds-badge-card np-tone-' + a.tone + (ok ? ' is-unlocked' : ' is-locked') + (isNew ? ' is-new' : '') + '" data-ds-badge="' + a.id + '">' +
                '<div class="ds-badge-top">' +
                '<span class="ds-badge-emoji" aria-hidden="true">' + a.emoji + '</span>' +
                '<span class="ds-badge-pill">' + (ok ? '<i data-lucide="circle-check"></i> Unlocked' : '<i data-lucide="lock"></i> Locked') + '</span>' +
                '</div>' +
                '<h3 class="ds-badge-title">' + esc(a.title) + '</h3>' +
                '<p class="ds-badge-req">Required streak: ' + plural(a.req, 'day') + '</p>' +
                '<p class="ds-badge-desc">' + esc(a.desc) + '</p>' +
                '<div class="ds-badge-progress">' +
                '<div class="np-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + a.req + '" aria-valuenow="' + shown + '" aria-label="' + esc(a.title) + ' progress"><div class="np-bar-fill ' + (ok ? 'np-bar-amber' : 'np-bar-green') + '" style="width:' + w + '%"></div></div>' +
                '<span>' + (ok ? 'Completed \u00B7 ' + a.req + '-day streak' : shown + ' / ' + a.req + ' days') + '</span>' +
                '</div>' +
                '</article>';
        }).join('');
        newBadges = {};
        wrap.innerHTML = '<div class="np-panel-head">' +
            '<div><h2 class="np-panel-title">Achievements</h2><p class="np-panel-sub">Unlock badges as your longest streak grows.</p></div>' +
            '<span class="np-pill np-pill-amber">' + unlockedCount + ' / ' + ACHIEVEMENTS.length + ' unlocked</span>' +
            '</div>' +
            '<div class="ds-badge-grid">' + cards + '</div>';
    }

    function renderAll() {
        var data = computeData();
        state.bestStreak = data.best;
        saveState();
        renderHero(data);
        renderStats(data);
        renderBudget(data);
        renderCalendar(data);
        renderWeekly(data);
        renderMilestones(data);
        renderAchievements(data);
        refreshIcons();
    }

    /* ---------------- modal helpers ---------------- */

    function openModal(modal, focusEl) {
        if (!modal) return;
        lastFocus = document.activeElement;
        modal.hidden = false;
        document.body.classList.add('np-modal-open');
        var target = focusEl || modal.querySelector('.np-modal-close');
        setTimeout(function () {
            if (target && typeof target.focus === 'function') {
                try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
            }
        }, 40);
        refreshIcons();
    }

    function closeModal(modal) {
        if (!modal || modal.hidden) return;
        modal.hidden = true;
        if (!document.querySelector('.np-modal:not([hidden])')) document.body.classList.remove('np-modal-open');
        if (lastFocus && document.contains(lastFocus) && typeof lastFocus.focus === 'function') {
            try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        }
        lastFocus = null;
    }

    function setSidebarActive(name) {
        $all('[data-ds-nav]').forEach(function (el) {
            var on = el.getAttribute('data-ds-nav') === name;
            el.classList.toggle('is-active', on);
            if (on) el.setAttribute('aria-current', 'location');
            else el.removeAttribute('aria-current');
        });
    }

    /* ---------------- budget modal ---------------- */

    function openBudget() {
        var input = $('#ds-budget-limit');
        if (!input) return;
        input.value = numText(state.limit);
        hideError('#ds-budget-error');
        openModal($('#ds-budget-modal'), input);
        setTimeout(function () {
            try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
        }, 60);
    }

    function onBudgetSubmit(event) {
        event.preventDefault();
        var raw = $('#ds-budget-limit').value.trim();
        var val = Number(raw);
        if (raw === '' || !isFinite(val) || val <= 0) return showError('#ds-budget-error', 'Enter a daily limit greater than \u20B90.');
        if (val > MAX_LIMIT) return showError('#ds-budget-error', 'Daily limit is too large.');
        val = Math.round(val * 100) / 100;
        hideError('#ds-budget-error');
        Spendly.put('/api/v1/streak/budget', { daily_limit_paise: Spendly.rupeesToPaise(val) }).then(function () {
            closeModal($('#ds-budget-modal'));
            return refreshData();
        }).then(function () {
            toast('Daily budget updated to ' + money(val) + '.', 'success');
        }).catch(function (err) {
            showError('#ds-budget-error', err.message || 'Could not update the budget. Try again.');
        });
    }

    /* ---------------- check-in modal ---------------- */

    function limitForKey(key) {
        var row = key && state.days ? state.days[key] : null;
        var recorded = row ? Number(row.limit) : 0;
        return isFinite(recorded) && recorded > 0 ? recorded : state.limit;
    }

    function syncCheckinSummary() {
        var form = $('#ds-checkin-form');
        if (!form) return;
        var raw = $('#ds-checkin-spent').value.trim();
        var spent = raw === '' ? 0 : Number(raw);
        if (!isFinite(spent) || spent < 0) spent = 0;
        var limit = limitForKey(pendingDate);
        var remaining = limit - spent;
        var pct = limit > 0 ? spent / limit * 100 : 0;

        $('#ds-ci-spent').textContent = money(spent);
        $('#ds-ci-limit').textContent = money(limit);
        var remEl = $('#ds-ci-remaining');
        if (remaining < 0) remEl.textContent = 'Over by ' + money(-remaining);
        else remEl.textContent = money(remaining);

        var spentTone = remaining < 0 ? 'ds-ci-red' : (pct >= 75 ? 'ds-ci-amber' : 'ds-ci-green');
        var remTone = remaining < 0 ? 'ds-ci-red' : (remaining < limit * 0.25 ? 'ds-ci-amber' : 'ds-ci-green');
        $('#ds-ci-tile-spent').className = 'ds-ci-tile ' + spentTone;
        $('#ds-ci-tile-remaining').className = 'ds-ci-tile ' + remTone;
    }

    function openCheckin(key) {
        key = key || todayIso();
        if (!isIsoKey(key)) return;
        if (key > todayIso()) {
            toast('You can only check in for today or a past day.', 'info');
            return;
        }
        pendingDate = key;
        var row = state.days[key] || null;
        var limit = limitForKey(key);
        var form = $('#ds-checkin-form');
        if (!form) return;
        form.reset();
        hideError('#ds-checkin-error');

        var isToday = key === todayIso();
        var titleEl = $('#ds-checkin-title');
        if (titleEl) {
            titleEl.textContent = isToday
                ? 'How did you manage your spending today?'
                : 'How did you manage your spending on ' + prettyDate(key) + '?';
        }
        var dateEl = $('#ds-checkin-date');
        if (dateEl) {
            dateEl.textContent = fullDate(key) + ' \u00B7 Daily limit ' + money(limit) + (row ? ' \u00B7 Editing saved check-in' : '');
        }
        $('#ds-checkin-spent-label').textContent = isToday ? "Today's spending (\u20B9)" : 'Spending on this day (\u20B9)';
        $('#ds-ci-spent-label').textContent = isToday ? "Today's spending" : "That day's spending";

        $('#ds-checkin-spent').value = row ? numText(row.spent) : '';
        $('#ds-checkin-essential').value = row && row.essential ? numText(row.essential) : '';
        $('#ds-checkin-note').value = row ? (row.note || '') : '';
        if (row) {
            var radio = form.querySelector('input[name="outcome"][value="' + row.status + '"]');
            if (radio) radio.checked = true;
        }
        syncCheckinSummary();
        openModal($('#ds-checkin-modal'), $('#ds-checkin-spent'));
    }

    function onCheckinSubmit(event) {
        event.preventDefault();
        var form = $('#ds-checkin-form');
        var key = pendingDate || todayIso();
        if (key > todayIso()) {
            closeModal($('#ds-checkin-modal'));
            toast('You can only check in for today or a past day.', 'error');
            return;
        }
        var limit = limitForKey(key);

        var spentRaw = $('#ds-checkin-spent').value.trim();
        if (spentRaw === '') return showError('#ds-checkin-error', 'Enter your spending amount. Enter 0 if you spent nothing.');
        var spent = Number(spentRaw);
        if (!isFinite(spent) || spent < 0) return showError('#ds-checkin-error', 'Spending amount must be \u20B90 or more.');
        if (spent > MAX_AMOUNT) return showError('#ds-checkin-error', 'Spending amount is too large.');
        spent = Math.round(spent * 100) / 100;

        var essentialRaw = $('#ds-checkin-essential').value.trim();
        var essential = essentialRaw === '' ? 0 : Number(essentialRaw);
        if (!isFinite(essential) || essential < 0) return showError('#ds-checkin-error', 'Essential expenses must be \u20B90 or more.');
        if (essential > MAX_AMOUNT) return showError('#ds-checkin-error', 'Essential expenses are too large.');
        essential = Math.round(essential * 100) / 100;

        var checked = form.querySelector('input[name="outcome"]:checked');
        if (!checked) return showError('#ds-checkin-error', 'Choose whether you stayed within your budget.');
        var outcome = checked.value === 'failed' ? 'failed' : 'success';
        var expected = spent <= limit ? 'success' : 'failed';
        if (outcome !== expected) {
            return showError('#ds-checkin-error', expected === 'success'
                ? money(spent) + ' is within your ' + money(limit) + ' limit. Pick "I stayed within my budget".'
                : money(spent) + ' is over your ' + money(limit) + ' limit. Pick "I exceeded my budget".');
        }

        var note = $('#ds-checkin-note').value.trim();
        if (note.length > 500) return showError('#ds-checkin-error', 'Notes must be 500 characters or fewer.');
        hideError('#ds-checkin-error');

        var wasExisting = !!state.days[key];
        Spendly.put('/api/v1/streak/checkins/' + key, {
            spent_paise: Spendly.rupeesToPaise(spent),
            essential_paise: Spendly.rupeesToPaise(essential),
            note: note,
            outcome: outcome
        }).then(function (result) {
            var newly = result.newly_unlocked || [];
            newly.forEach(function (a) { newBadges[a.id] = true; });
            closeModal($('#ds-checkin-modal'));
            return refreshData().then(function () {
                var after = computeData();
                if (outcome === 'success') {
                    var msg = 'Check-in saved. You stayed within your ' + money(limit) + ' daily budget.';
                    if (after.streak > 1) msg += ' Current streak: ' + plural(after.streak, 'day') + '.';
                    toast(msg, 'success');
                } else {
                    toast('Check-in saved. You went ' + money(spent - limit) + ' over budget. Tomorrow is a fresh start.', 'warning');
                }
                if (result.milestone_reached) {
                    toast('Milestone reached: ' + result.milestone_reached + '-day streak!', 'success');
                }
                ACHIEVEMENTS.forEach(function (a) {
                    if (newly.some(function (n) { return n.id === a.id; })) {
                        toast('Achievement unlocked: ' + a.emoji + ' ' + a.title + '!', 'success');
                    }
                });
                if (!after.todayRow && key !== todayIso()) {
                    toast('Entry ' + (wasExisting ? 'updated' : 'added') + ' for ' + prettyDate(key) + '.', 'info');
                }
            });
        }).catch(function (err) {
            showError('#ds-checkin-error', err.message || 'Could not save the check-in. Try again.');
        });
    }

    /* ---------------- calendar ---------------- */

    function shiftMonth(delta) {
        if (!calMonth) calMonth = monthStart(fromIso(todayIso()));
        var next = new Date(calMonth.getFullYear(), calMonth.getMonth() + delta, 1);
        calMonth = next;
        loadCalendarMonth(next).then(function () {
            renderCalendar(computeData());
            refreshIcons();
        }).catch(function (err) {
            toast(err.message || 'Could not load the calendar.', 'error');
        });
    }

    function resetCalendarMonth() {
        calMonth = monthStart(fromIso(todayIso()));
        loadCalendarMonth(calMonth).then(function () {
            renderCalendar(computeData());
            refreshIcons();
        }).catch(function (err) {
            toast(err.message || 'Could not load the calendar.', 'error');
        });
    }

    function detailRow(icon, label, value) {
        return '<div class="np-detail-item"><span><i data-lucide="' + icon + '"></i>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
    }

    function openDayDetail(key) {
        if (!isIsoKey(key)) return;
        var data = computeData();
        var row = state.days[key] || null;
        var milestone = data.milestoneDates[key] || 0;
        var tKey = todayIso();
        var modal = $('#ds-day-modal');
        var pill = $('#ds-day-pill');
        var label, tone;

        if (row) {
            if (row.status === 'failed') { label = 'Over budget'; tone = 'red'; }
            else if (milestone) { label = 'Milestone day \u00B7 ' + milestone + '-day streak'; tone = 'amber'; }
            else { label = 'Within budget'; tone = 'green'; }
        } else if (key > tKey) {
            label = 'Upcoming day'; tone = 'grey';
        } else if (key === tKey) {
            label = 'Today \u00B7 not checked in'; tone = 'grey';
        } else {
            label = 'Unconfirmed'; tone = 'grey';
        }
        pill.className = 'np-pill np-pill-' + tone;
        pill.textContent = label;
        $('#ds-day-title').textContent = fullDate(key);

        var body = '';
        if (row) {
            var usedLimit = Number(row.limit) > 0 ? Number(row.limit) : state.limit;
            var spent = Number(row.spent) || 0;
            var diff = usedLimit - spent;
            body += '<div class="np-detail-grid">';
            body += detailRow('wallet', 'Spending amount', money(spent));
            body += detailRow('target', 'Daily limit', money(usedLimit));
            body += row.status === 'success'
                ? detailRow('circle-check', 'Under budget by', money(Math.max(0, diff)))
                : detailRow('circle-alert', 'Over budget by', money(Math.max(0, -diff)));
            if (row.essential > 0) body += detailRow('shield-check', 'Essential expenses', money(row.essential) + ' (not counted)');
            if (milestone) body += detailRow('star', 'Milestone', milestone + '-day streak');
            body += '</div>';
            body += '<div class="np-detail-note"><span>Daily note</span><p>' + (row.note ? esc(row.note) : '<em>No note added.</em>') + '</p></div>';
            body += '<div class="ds-day-actions"><button type="button" class="btn-primary np-btn" data-ds-day-edit="' + key + '"><i data-lucide="pencil"></i> ' + (key === tKey ? "Edit Today's Check-in" : 'Edit This Entry') + '</button></div>';
        } else if (key > tKey) {
            body += '<p class="np-detail-empty"><i data-lucide="calendar"></i><span>This day is still ahead. Check in on the day to record your spending.</span></p>';
        } else {
            body += '<p class="np-detail-empty"><i data-lucide="info"></i><span>No check-in recorded for this day. Unconfirmed days stay grey and do not break your streak. ' + (key === tKey ? 'Check in before the day ends.' : 'You can add an entry for this day.') + '</span></p>' +
                '<div class="ds-day-actions"><button type="button" class="btn-primary np-btn" data-ds-day-checkin="' + key + '"><i data-lucide="calendar-check"></i> ' + (key === tKey ? 'Check in for today' : 'Check in for this day') + '</button></div>';
        }
        $('#ds-day-body').innerHTML = body;
        openModal(modal);
        refreshIcons();
    }

    /* ---------------- events ---------------- */

    function bindEvents() {
        document.addEventListener('click', function (event) {
            var t = event.target;
            if (!(t instanceof Element)) return;

            if (t.closest('#ds-hero-checkin') || t.closest('#ds-open-checkin')) { openCheckin(todayIso()); return; }
            if (t.closest('#ds-hero-budget') || t.closest('#ds-edit-budget')) { openBudget(); return; }

            var chip = t.closest('[data-ds-budget]');
            if (chip) {
                var input = $('#ds-budget-limit');
                if (input) {
                    input.value = chip.getAttribute('data-ds-budget');
                    hideError('#ds-budget-error');
                    input.focus();
                }
                return;
            }

            var editBtn = t.closest('[data-ds-day-edit]');
            if (editBtn) {
                var editKey = editBtn.getAttribute('data-ds-day-edit');
                closeModal($('#ds-day-modal'));
                setTimeout(function () { openCheckin(editKey); }, 130);
                return;
            }
            var ciBtn = t.closest('[data-ds-day-checkin]');
            if (ciBtn) {
                var ciKey = ciBtn.getAttribute('data-ds-day-checkin');
                closeModal($('#ds-day-modal'));
                setTimeout(function () { openCheckin(ciKey); }, 130);
                return;
            }

            var closeBtn = t.closest('[data-close-modal]');
            if (closeBtn) {
                var modalToClose = closeBtn.closest('.np-modal');
                if (modalToClose) closeModal(modalToClose);
                return;
            }

            var calNav = t.closest('[data-ds-cal-nav]');
            if (calNav) { shiftMonth(Number(calNav.getAttribute('data-ds-cal-nav'))); return; }
            if (t.closest('[data-ds-cal-today]')) { resetCalendarMonth(); return; }

            var dayBtn = t.closest('[data-ds-date]');
            if (dayBtn) { openDayDetail(dayBtn.getAttribute('data-ds-date')); return; }

            var sideLink = t.closest('[data-ds-nav]');
            if (sideLink) {
                event.preventDefault();
                var name = sideLink.getAttribute('data-ds-nav');
                setSidebarActive(name);
                var target = document.getElementById('ds-' + name);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                return;
            }

            var backdrop = t.closest('.np-modal');
            if (backdrop && t === backdrop) closeModal(backdrop);
        });

        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            var open = $all('.np-modal').filter(function (m) { return !m.hidden; });
            if (open.length) closeModal(open[open.length - 1]);
        });

        $('#ds-budget-form').addEventListener('submit', onBudgetSubmit);
        $('#ds-checkin-form').addEventListener('submit', onCheckinSubmit);
        $('#ds-checkin-form').addEventListener('input', function (event) {
            var t = event.target;
            if (!t) return;
            if (t.id === 'ds-checkin-spent') {
                syncCheckinSummary();
                var raw = t.value.trim();
                var val = Number(raw);
                if (raw !== '' && isFinite(val) && val >= 0) {
                    var outcome = val <= limitForKey(pendingDate) ? 'success' : 'failed';
                    var radio = $('#ds-checkin-form').querySelector('input[name="outcome"][value="' + outcome + '"]');
                    if (radio) radio.checked = true;
                }
            }
        });
    }

    function init() {
        refreshIcons();
        if (!window.SPENDLY_AUTHENTICATED) {
            showLoginRequired();
            return;
        }
        bindEvents();
        var loading = $('#ds-loading');
        var main = $('#ds-main');
        refreshData().then(function () {
            if (loading) loading.hidden = true;
            if (main) main.hidden = false;
        }).catch(function (err) {
            if (loading) loading.hidden = true;
            if (main) {
                main.hidden = false;
                main.innerHTML = Spendly.loginCard('Could not load your streak', err.message || 'Try again later.');
            }
            refreshIcons();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
