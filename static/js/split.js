/* Split Expenses — frontend only demo.
   State lives in localStorage. No backend calls.
   All amounts are stored as integer paise to keep the maths exact. */
(function () {
    'use strict';

    var STORAGE_KEY = 'spendly_split_v1';
    var MAX_AMOUNT_PAISE = 1000000000; /* ₹10,00,00,000 */
    var MAX_GROUP_NAME = 50;
    var MAX_MEMBER_NAME = 40;
    var MAX_EXPENSE_TITLE = 80;
    var MAX_NOTE = 200;
    var MAX_MEMBERS = 30;
    var TONES = ['amber', 'green', 'blue', 'violet', 'red'];
    var BAR_BY_TONE = { amber: 'np-bar-amber', green: 'np-bar-green', blue: 'np-bar-blue', violet: 'sp-bar-violet', red: 'np-bar-red' };
    var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    var state = null;
    var ui = {
        filterMember: 'all',
        filterDate: '',
        pendingExpenseId: null,
        draftMembers: [],
        confirmAction: null
    };
    var lastFocus = null;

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
    function todayIso() { return iso(new Date()); }
    function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
    function isIsoKey(k) { return /^\d{4}-\d{2}-\d{2}$/.test(k) && !isNaN(fromIso(k).getTime()); }
    function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
    function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

    function prettyDate(v) {
        var d = typeof v === 'string' ? fromIso(v) : v;
        return d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
    }

    function uid(prefix) {
        return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    function cleanName(v, max) {
        return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
    }

    function money(paise) {
        var n = Math.round(Number(paise) || 0);
        var neg = n < 0;
        var abs = Math.abs(n);
        var rupees = Math.floor(abs / 100);
        var p = abs % 100;
        var out = '\u20B9' + rupees.toLocaleString('en-IN');
        if (p) out += '.' + pad(p);
        return (neg ? '-' : '') + out;
    }

    function paiseToInput(paise) {
        var n = Math.round(Number(paise) || 0);
        var frac = n % 100;
        var whole = Math.floor(n / 100);
        return frac ? whole + '.' + pad(frac) : String(whole);
    }

    function initials(name) {
        var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return '?';
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
    }

    function toneFor(name) {
        var s = String(name || '');
        var sum = 0;
        for (var i = 0; i < s.length; i++) sum += s.charCodeAt(i);
        return TONES[sum % TONES.length];
    }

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
        var wrap = $('#sp-toasts');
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

    /* ---------------- storage & seed ---------------- */

    function buildSeed() {
        var today = new Date();
        function day(offset) { return iso(addDays(today, offset)); }

        var roommates = {
            id: 'grp-roommates',
            name: 'Roommates',
            createdAt: Date.now() - 6 * 86400000,
            members: [
                { id: 'mem-you', name: 'You' },
                { id: 'mem-rahul', name: 'Rahul' },
                { id: 'mem-aman', name: 'Aman' },
                { id: 'mem-rohit', name: 'Rohit' }
            ],
            expenses: [
                { id: 'exp-1', title: 'Groceries', amountPaise: 100000, payerId: 'mem-rahul', date: day(-5), note: 'Weekly groceries for the apartment.', createdAt: Date.now() - 5 * 86400000 },
                { id: 'exp-2', title: 'Electricity Bill', amountPaise: 60000, payerId: 'mem-aman', date: day(-4), note: 'Monthly electricity bill.', createdAt: Date.now() - 4 * 86400000 },
                { id: 'exp-3', title: 'Dinner', amountPaise: 90000, payerId: 'mem-rohit', date: day(-3), note: 'Dinner with the flatmates.', createdAt: Date.now() - 3 * 86400000 },
                { id: 'exp-4', title: 'Snacks', amountPaise: 50000, payerId: 'mem-you', date: day(-2), note: 'Movie night snacks.', createdAt: Date.now() - 2 * 86400000 }
            ],
            payments: []
        };

        var goaTrip = {
            id: 'grp-goa',
            name: 'Goa Trip',
            createdAt: Date.now() - 9 * 86400000,
            members: [
                { id: 'mem-g-you', name: 'You' },
                { id: 'mem-g-neha', name: 'Neha' },
                { id: 'mem-g-kabir', name: 'Kabir' }
            ],
            expenses: [
                { id: 'exp-g1', title: 'Cab to Airport', amountPaise: 84050, payerId: 'mem-g-you', date: day(-8), note: 'Shared cab to the airport.', createdAt: Date.now() - 8 * 86400000 },
                { id: 'exp-g2', title: 'Beach Resort', amountPaise: 640000, payerId: 'mem-g-neha', date: day(-7), note: 'Two nights, one room.', createdAt: Date.now() - 7 * 86400000 },
                { id: 'exp-g3', title: 'Lunch at Shack', amountPaise: 125025, payerId: 'mem-g-kabir', date: day(-6), note: 'Seafood lunch by the beach.', createdAt: Date.now() - 6 * 86400000 },
                { id: 'exp-g4', title: 'Water Sports', amountPaise: 180000, payerId: 'mem-g-you', date: day(-5), note: 'Jet ski and parasailing.', createdAt: Date.now() - 5 * 86400000 }
            ],
            payments: [
                { id: 'pay-seed-1', fromId: 'mem-g-you', toId: 'mem-g-neha', amountPaise: 50000, paidAt: Date.now() - 1 * 86400000 }
            ]
        };

        return { activeGroupId: 'grp-roommates', groups: [roommates, goaTrip] };
    }

    function loadState() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                var parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && Array.isArray(parsed.groups)) {
                    var groups = [];
                    var groupIds = {};
                    parsed.groups.forEach(function (g) {
                        if (!g || typeof g !== 'object') return;
                        var name = cleanName(g.name, MAX_GROUP_NAME);
                        if (!name) return;
                        var gid = (typeof g.id === 'string' && g.id && !groupIds[g.id]) ? g.id : uid('grp');
                        groupIds[gid] = true;

                        var members = [];
                        var memberIds = {};
                        var memberNames = {};
                        if (Array.isArray(g.members)) {
                            g.members.forEach(function (m) {
                                if (!m || typeof m !== 'object') return;
                                var mn = cleanName(m.name, MAX_MEMBER_NAME);
                                if (!mn) return;
                                var lower = mn.toLowerCase();
                                if (memberNames[lower]) return;
                                var mid = (typeof m.id === 'string' && m.id && !memberIds[m.id]) ? m.id : uid('mem');
                                memberIds[mid] = true;
                                memberNames[lower] = true;
                                members.push({ id: mid, name: mn });
                            });
                        }
                        if (!members.length) return;

                        var expenses = [];
                        var expenseIds = {};
                        if (Array.isArray(g.expenses)) {
                            g.expenses.forEach(function (e) {
                                if (!e || typeof e !== 'object') return;
                                var title = cleanName(e.title, MAX_EXPENSE_TITLE);
                                var amt = Math.round(Number(e.amountPaise));
                                if (!title || !isFinite(amt) || amt <= 0 || amt > MAX_AMOUNT_PAISE) return;
                                if (!memberIds[e.payerId]) return;
                                if (!isIsoKey(e.date)) return;
                                var eid = (typeof e.id === 'string' && e.id && !expenseIds[e.id]) ? e.id : uid('exp');
                                expenseIds[eid] = true;
                                expenses.push({
                                    id: eid,
                                    title: title,
                                    amountPaise: amt,
                                    payerId: e.payerId,
                                    date: e.date,
                                    note: String(e.note == null ? '' : e.note).slice(0, MAX_NOTE),
                                    createdAt: Number(e.createdAt) || Date.now()
                                });
                            });
                        }

                        var payments = [];
                        var paymentIds = {};
                        if (Array.isArray(g.payments)) {
                            g.payments.forEach(function (p) {
                                if (!p || typeof p !== 'object') return;
                                var amt = Math.round(Number(p.amountPaise));
                                if (!isFinite(amt) || amt <= 0 || amt > MAX_AMOUNT_PAISE) return;
                                if (!memberIds[p.fromId] || !memberIds[p.toId] || p.fromId === p.toId) return;
                                var pid = (typeof p.id === 'string' && p.id && !paymentIds[p.id]) ? p.id : uid('pay');
                                paymentIds[pid] = true;
                                payments.push({
                                    id: pid,
                                    fromId: p.fromId,
                                    toId: p.toId,
                                    amountPaise: amt,
                                    paidAt: Number(p.paidAt) || Date.now()
                                });
                            });
                        }

                        groups.push({
                            id: gid,
                            name: name,
                            members: members,
                            expenses: expenses,
                            payments: payments,
                            createdAt: Number(g.createdAt) || Date.now()
                        });
                    });

                    var activeId = null;
                    for (var i = 0; i < groups.length; i++) {
                        if (groups[i].id === parsed.activeGroupId) { activeId = groups[i].id; break; }
                    }
                    if (!activeId && groups.length) activeId = groups[0].id;
                    return { activeGroupId: activeId, groups: groups };
                }
            }
        } catch (e) { /* storage can fail; fall back to demo */ }
        return buildSeed();
    }

    function saveState() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    }

    function getActiveGroup() {
        if (!state || !Array.isArray(state.groups) || !state.groups.length) return null;
        for (var i = 0; i < state.groups.length; i++) {
            if (state.groups[i].id === state.activeGroupId) return state.groups[i];
        }
        return null;
    }

    function findMember(group, id) {
        if (!group) return null;
        for (var i = 0; i < group.members.length; i++) {
            if (group.members[i].id === id) return group.members[i];
        }
        return null;
    }

    function findExpense(group, id) {
        if (!group) return null;
        for (var i = 0; i < group.expenses.length; i++) {
            if (group.expenses[i].id === id) return group.expenses[i];
        }
        return null;
    }

    /* ---------------- split logic ---------------- */

    function computeGroup(group) {
        var members = group.members || [];
        var expenses = group.expenses || [];
        var payments = group.payments || [];
        var n = members.length;

        var totalPaise = 0;
        expenses.forEach(function (e) { totalPaise += e.amountPaise; });

        var baseShare = n ? Math.floor(totalPaise / n) : 0;
        var remainder = n ? totalPaise - baseShare * n : 0;

        var rows = members.map(function (m, i) {
            return {
                id: m.id,
                name: m.name,
                index: i,
                paidPaise: 0,
                sharePaise: baseShare + (i < remainder ? 1 : 0),
                netPaise: 0
            };
        });
        var byId = {};
        rows.forEach(function (r) { byId[r.id] = r; });

        expenses.forEach(function (e) {
            if (byId[e.payerId]) byId[e.payerId].paidPaise += e.amountPaise;
        });

        rows.forEach(function (r) { r.netPaise = r.paidPaise - r.sharePaise; });

        /* A completed payment moves cash from the payer to the receiver,
           so it raises the payer's net position and lowers the receiver's. */
        payments.forEach(function (p) {
            if (byId[p.fromId] && byId[p.toId]) {
                byId[p.fromId].netPaise += p.amountPaise;
                byId[p.toId].netPaise -= p.amountPaise;
            }
        });

        var creditors = rows.filter(function (r) { return r.netPaise > 0; })
            .map(function (r) { return { row: r, left: r.netPaise, order: r.index }; })
            .sort(function (a, b) { return b.left - a.left || a.order - b.order; });

        var debtors = rows.filter(function (r) { return r.netPaise < 0; })
            .map(function (r) { return { row: r, left: -r.netPaise, order: r.index }; })
            .sort(function (a, b) { return b.left - a.left || a.order - b.order; });

        /* Greedy matching: each step clears at least one person, so the
           group settles in at most (members - 1) transfers. */
        var pending = [];
        var ci = 0, di = 0;
        while (ci < creditors.length && di < debtors.length) {
            var credit = creditors[ci];
            var debt = debtors[di];
            var amount = Math.min(credit.left, debt.left);
            if (amount > 0) {
                pending.push({
                    fromId: debt.row.id,
                    toId: credit.row.id,
                    amountPaise: amount
                });
            }
            credit.left -= amount;
            debt.left -= amount;
            if (credit.left === 0) ci++;
            if (debt.left === 0) di++;
        }

        var pendingTotal = 0;
        pending.forEach(function (p) { pendingTotal += p.amountPaise; });

        var completed = payments.slice().sort(function (a, b) { return (b.paidAt || 0) - (a.paidAt || 0); });

        return {
            rows: rows,
            byId: byId,
            members: members,
            n: n,
            count: expenses.length,
            totalPaise: totalPaise,
            shareDisplayPaise: n ? Math.round(totalPaise / n) : 0,
            pending: pending,
            pendingTotal: pendingTotal,
            payments: completed
        };
    }

    /* ---------------- rendering: sidebar ---------------- */

    function renderSidebar() {
        var wrap = $('#sp-group-list');
        if (!wrap) return;
        if (!state.groups.length) {
            wrap.innerHTML = '<p class="sp-group-empty">No groups yet</p>';
            return;
        }
        wrap.innerHTML = state.groups.map(function (g) {
            var active = g.id === state.activeGroupId;
            return '<button type="button" class="np-side-link sp-group-btn' + (active ? ' is-active' : '') + '"' +
                ' data-sp-group="' + esc(g.id) + '" title="' + esc(g.name) + '"' +
                (active ? ' aria-current="true"' : '') + '>' +
                '<i data-lucide="users"></i>' +
                '<span>' + esc(g.name) + '</span>' +
                '<em class="sp-group-count">' + g.members.length + '</em>' +
                '</button>';
        }).join('');
    }

    /* ---------------- rendering: main ---------------- */

    function statsCards(data) {
        var pendingNote = data.pending.length
            ? plural(data.pending.length, 'transfer') + ' pending'
            : (data.count ? 'All balances are settled' : 'No expenses yet');
        return '<article class="np-card np-stat-card np-tone-amber">' +
            '<span class="np-stat-icon"><i data-lucide="receipt"></i></span>' +
            '<span class="np-stat-label">Total group expenses</span>' +
            '<strong class="np-stat-value">' + money(data.totalPaise) + '</strong>' +
            '<span class="np-stat-note">' + plural(data.count, 'expense') + ' across ' + plural(data.n, 'member') + '</span>' +
            '</article>' +
            '<article class="np-card np-stat-card np-tone-blue">' +
            '<span class="np-stat-icon"><i data-lucide="scale"></i></span>' +
            '<span class="np-stat-label">Per person share</span>' +
            '<strong class="np-stat-value">' + money(data.shareDisplayPaise) + '</strong>' +
            '<span class="np-stat-note">' + (data.n > 1 ? 'Total \u00F7 ' + data.n + ' members' : 'Add members to split the total') + '</span>' +
            '</article>' +
            '<article class="np-card np-stat-card np-tone-violet">' +
            '<span class="np-stat-icon"><i data-lucide="users"></i></span>' +
            '<span class="np-stat-label">Total members</span>' +
            '<strong class="np-stat-value">' + data.n + '</strong>' +
            '<span class="np-stat-note">Each member pays an equal share</span>' +
            '</article>' +
            '<article class="np-card np-stat-card np-tone-' + (data.pending.length ? 'red' : 'green') + '">' +
            '<span class="np-stat-icon"><i data-lucide="hand-coins"></i></span>' +
            '<span class="np-stat-label">Pending settlements</span>' +
            '<strong class="np-stat-value">' + money(data.pendingTotal) + '</strong>' +
            '<span class="np-stat-note">' + pendingNote + '</span>' +
            '</article>';
    }

    function settlementsCard(group, data) {
        var headPill;
        if (!data.count && !data.pending.length) {
            headPill = '<span class="np-pill np-pill-grey"><i data-lucide="clock"></i> Nothing to settle</span>';
        } else if (data.pending.length) {
            headPill = '<span class="np-pill np-pill-amber"><i data-lucide="clock"></i> ' + data.pending.length + ' pending</span>';
        } else {
            headPill = '<span class="np-pill np-pill-green"><i data-lucide="circle-check"></i> Settled</span>';
        }

        var body = '';
        if (!data.count && !data.pending.length) {
            body = '<div class="np-empty np-empty-inline sp-empty-tight">' +
                '<span class="np-empty-icon"><i data-lucide="hand-coins"></i></span>' +
                '<h3>No expenses to settle yet</h3>' +
                '<p>Add an expense and Spendly will show exactly who should pay whom.</p>' +
                '<button type="button" class="btn-primary np-btn" data-sp-add-expense><i data-lucide="plus"></i> Add Expense</button>' +
                '</div>';
        } else if (data.pending.length) {
            var rows = data.pending.map(function (p) {
                var from = data.byId[p.fromId];
                var to = data.byId[p.toId];
                return '<li class="sp-settle-row" aria-label="' + esc(from.name) + ' pays ' + esc(to.name) + ' ' + esc(money(p.amountPaise)) + '">' +
                    '<div class="sp-settle-people">' +
                    '<span class="sp-person"><span class="sp-avatar np-tone-red" aria-hidden="true">' + esc(initials(from.name)) + '</span><strong>' + esc(from.name) + '</strong></span>' +
                    '<span class="sp-arrow" aria-hidden="true"><i data-lucide="arrow-right"></i></span>' +
                    '<span class="sp-person"><span class="sp-avatar np-tone-green" aria-hidden="true">' + esc(initials(to.name)) + '</span><strong>' + esc(to.name) + '</strong></span>' +
                    '</div>' +
                    '<span class="sp-settle-amount">' + money(p.amountPaise) + '</span>' +
                    '<button type="button" class="sp-settle-btn" data-sp-pay-from="' + esc(p.fromId) + '" data-sp-pay-to="' + esc(p.toId) + '">' +
                    '<i data-lucide="check"></i> Mark as Paid</button>' +
                    '</li>';
            }).join('');
            body = '<ul class="sp-settle-list">' + rows + '</ul>';
        } else {
            body = '<div class="sp-all-settled" role="status">' +
                '<span class="sp-all-icon"><i data-lucide="party-popper"></i></span>' +
                '<div><strong>All balances are settled!</strong>' +
                '<p>No pending transfers. Every member is square with the group.</p></div>' +
                '</div>';
        }

        if (data.payments.length) {
            var doneRows = data.payments.map(function (p) {
                var from = data.byId[p.fromId];
                var to = data.byId[p.toId];
                var fromName = from ? from.name : 'Removed member';
                var toName = to ? to.name : 'Removed member';
                return '<li class="sp-done-row">' +
                    '<span class="sp-done-icon" aria-hidden="true"><i data-lucide="circle-check"></i></span>' +
                    '<span class="sp-done-text"><strong>' + esc(fromName) + '</strong> paid <strong>' + esc(toName) + '</strong>' +
                    '<span class="sp-done-meta">Completed on ' + prettyDate(new Date(p.paidAt || Date.now())) + '</span></span>' +
                    '<span class="sp-done-amt">' + money(p.amountPaise) + '</span>' +
                    '<button type="button" class="sp-undo-btn" data-sp-undo="' + esc(p.id) + '" title="Move this payment back to pending"><i data-lucide="undo-2"></i> Undo</button>' +
                    '</li>';
            }).join('');
            body += '<div class="sp-done-head">' +
                '<h3>Completed settlements</h3>' +
                '<span class="np-pill np-pill-green"><i data-lucide="circle-check"></i> ' + plural(data.payments.length, 'payment') + '</span>' +
                '</div>' +
                '<ul class="sp-done-list">' + doneRows + '</ul>';
        }

        body += '<p class="sp-formula"><i data-lucide="info"></i><span>Equal share = total expenses \u00F7 number of members. Balance = amount paid \u2212 equal share. Spendly nets every expense across the whole group, then matches debtors and creditors to clear every balance in at most (members \u2212 1) transfers.</span></p>';

        return '<div class="np-card sp-settle-card">' +
            '<div class="sp-card-head">' +
            '<div><h2 class="np-card-title">Settlement suggestions</h2><p class="np-card-sub">A short list of transfers that clears every balance.</p></div>' +
            '<div class="sp-card-head-right">' + headPill + '</div>' +
            '</div>' +
            body +
            '</div>';
    }

    function membersCard(group, data) {
        var rows = data.rows.map(function (m) {
            var tone = toneFor(m.name);
            var barCls = BAR_BY_TONE[tone] || 'np-bar-amber';
            var w = data.totalPaise > 0 ? m.paidPaise / data.totalPaise * 100 : 0;
            var pct = data.totalPaise > 0 ? Math.round(m.paidPaise / data.totalPaise * 100) : 0;
            var pill;
            if (m.netPaise > 0) {
                pill = '<span class="np-pill np-pill-green sp-member-bal"><i data-lucide="arrow-down-left"></i> Gets back ' + money(m.netPaise) + '</span>';
            } else if (m.netPaise < 0) {
                pill = '<span class="np-pill np-pill-red sp-member-bal"><i data-lucide="arrow-up-right"></i> Owes ' + money(-m.netPaise) + '</span>';
            } else {
                pill = '<span class="np-pill np-pill-grey sp-member-bal"><i data-lucide="check"></i> ' + (data.count ? 'Settled' : 'No balance') + '</span>';
            }
            return '<div class="sp-member-row">' +
                '<span class="sp-avatar np-tone-' + tone + '" aria-hidden="true">' + esc(initials(m.name)) + '</span>' +
                '<div class="sp-member-main">' +
                '<div class="sp-member-top">' +
                '<strong class="sp-member-name">' + esc(m.name) + '</strong>' +
                '<span class="sp-member-paid">Paid ' + money(m.paidPaise) + '</span>' +
                pill +
                '</div>' +
                '<div class="np-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + clamp(pct, 0, 100) + '" aria-label="' + esc(m.name) + ' share of total spending"><div class="np-bar-fill ' + barCls + '" style="width:' + clamp(w, 0, 100).toFixed(1) + '%"></div></div>' +
                '<div class="sp-member-meta"><span>Share ' + money(m.sharePaise) + '</span><span>' + pct + '% of total paid</span></div>' +
                '</div>' +
                '<button type="button" class="sp-remove-btn" data-sp-remove-member="' + esc(m.id) + '" aria-label="Remove ' + esc(m.name) + '" title="Remove member"' + (data.n <= 1 ? ' disabled' : '') + '><i data-lucide="user-minus"></i></button>' +
                '</div>';
        }).join('');

        return '<div class="np-card sp-members-card">' +
            '<div class="sp-card-head">' +
            '<div><h2 class="np-card-title">Members &amp; contributions</h2><p class="np-card-sub">What each person paid, their equal share and their balance right now.</p></div>' +
            '<div class="sp-card-head-right">' +
            '<span class="np-pill np-pill-grey"><i data-lucide="users"></i> ' + plural(data.n, 'member') + '</span>' +
            '<button type="button" class="np-btn-quiet" data-sp-add-member><i data-lucide="user-plus"></i> Add Member</button>' +
            '</div>' +
            '</div>' +
            '<div class="sp-member-list">' + rows + '</div>' +
            '</div>';
    }

    function renderHistory(group, data, focusId) {
        var wrap = $('#sp-history');
        if (!wrap) return;

        var isFiltered = ui.filterMember !== 'all' || ui.filterDate !== '';
        var list = group.expenses.slice().sort(function (a, b) {
            if (a.date === b.date) return (b.createdAt || 0) - (a.createdAt || 0);
            return a.date < b.date ? 1 : -1;
        }).filter(function (e) {
            if (ui.filterMember !== 'all' && e.payerId !== ui.filterMember) return false;
            if (ui.filterDate && e.date !== ui.filterDate) return false;
            return true;
        });

        var filters = '';
        if (data.count > 0) {
            var options = '<option value="all">All members</option>' + group.members.map(function (m) {
                return '<option value="' + esc(m.id) + '"' + (ui.filterMember === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>';
            }).join('');
            filters = '<div class="sp-filters">' +
                '<div class="sp-filter"><label for="sp-filter-member">Filter by member</label>' +
                '<select id="sp-filter-member" class="form-input">' + options + '</select></div>' +
                '<div class="sp-filter"><label for="sp-filter-date">Filter by date</label>' +
                '<input type="date" id="sp-filter-date" class="form-input" value="' + esc(ui.filterDate) + '"></div>' +
                '<button type="button" class="np-btn-quiet sp-clear-filters" id="sp-clear-filters"' + (isFiltered ? '' : ' disabled') + '><i data-lucide="x"></i> Clear</button>' +
                '</div>';
            if (isFiltered) {
                filters += '<p class="sp-filter-note"><i data-lucide="filter"></i><span>Showing ' + list.length + ' of ' + plural(data.count, 'expense') + '.</span></p>';
            }
        }

        var body = '';
        if (data.count === 0) {
            body = '<div class="np-empty np-empty-inline sp-empty-tight">' +
                '<span class="np-empty-icon"><i data-lucide="receipt"></i></span>' +
                '<h3>No expenses yet</h3>' +
                '<p>Add the first shared expense. Spendly will split it equally and show who owes whom.</p>' +
                '<button type="button" class="btn-primary np-btn" data-sp-add-expense><i data-lucide="plus"></i> Add first expense</button>' +
                '</div>';
        } else if (!list.length) {
            body = '<div class="np-empty np-empty-inline">' +
                '<span class="np-empty-icon"><i data-lucide="filter"></i></span>' +
                '<h3>No expenses match these filters</h3>' +
                '<p>Try another member or date, or clear the filters to see every expense again.</p>' +
                '<button type="button" class="np-btn-quiet sp-clear-filters-inline" data-sp-clear-filters><i data-lucide="x"></i> Clear filters</button>' +
                '</div>';
        } else {
            var rows = list.map(function (e) {
                var payer = data.byId[e.payerId];
                var payerName = payer ? payer.name : 'Unknown';
                var payerTone = payer ? toneFor(payer.name) : 'amber';
                return '<tr>' +
                    '<td class="sp-td-exp" data-label="Expense">' +
                    '<span class="sp-exp-title">' + esc(e.title) + '</span>' +
                    (e.note ? '<span class="sp-exp-note">' + esc(e.note) + '</span>' : '') +
                    '</td>' +
                    '<td class="sp-td-payer" data-label="Paid by">' +
                    '<span class="sp-payer"><span class="sp-avatar sp-avatar-sm np-tone-' + payerTone + '" aria-hidden="true">' + esc(initials(payerName)) + '</span><span>' + esc(payerName) + '</span></span>' +
                    '</td>' +
                    '<td class="sp-td-date" data-label="Date"><span class="sp-date">' + prettyDate(e.date) + '</span></td>' +
                    '<td class="sp-td-amt" data-label="Amount"><span class="sp-amt">' + money(e.amountPaise) + '</span></td>' +
                    '<td class="sp-td-act" data-label="Actions">' +
                    '<div class="sp-row-actions">' +
                    '<button type="button" class="sp-act-btn" data-sp-edit-expense="' + esc(e.id) + '" aria-label="Edit ' + esc(e.title) + '" title="Edit expense"><i data-lucide="pencil"></i></button>' +
                    '<button type="button" class="sp-act-btn sp-act-del" data-sp-delete-expense="' + esc(e.id) + '" aria-label="Delete ' + esc(e.title) + '" title="Delete expense"><i data-lucide="trash-2"></i></button>' +
                    '</div>' +
                    '</td>' +
                    '</tr>';
            }).join('');
            body = '<div class="sp-table-wrap"><table class="sp-table">' +
                '<thead><tr><th scope="col">Expense</th><th scope="col">Paid by</th><th scope="col">Date</th><th scope="col">Amount</th><th scope="col" class="sp-th-act">Actions</th></tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
                '</table></div>';
        }

        wrap.innerHTML = '<div class="np-card sp-history-card">' +
            '<div class="sp-card-head">' +
            '<div><h2 class="np-card-title">Expense history</h2><p class="np-card-sub">Every shared cost, newest first. Edit or delete any entry.</p></div>' +
            '<div class="sp-card-head-right"><span class="np-pill np-pill-amber"><i data-lucide="receipt"></i> ' + plural(data.count, 'expense') + '</span></div>' +
            '</div>' +
            filters +
            body +
            '</div>';

        if (focusId) {
            var focusEl = $('#' + focusId);
            if (focusEl && typeof focusEl.focus === 'function') {
                try { focusEl.focus({ preventScroll: true }); } catch (e) { focusEl.focus(); }
            }
        }
    }

    function renderMain() {
        var main = $('#sp-main');
        if (!main) return;
        var group = getActiveGroup();

        if (!group) {
            main.innerHTML = '<div class="np-page-head sp-head">' +
                '<div><span class="np-eyebrow"><i data-lucide="hand-coins"></i> Split Expenses</span>' +
                '<h1 class="np-title">Split expenses without the awkward maths</h1>' +
                '<p class="np-subtitle">Create a group, add shared costs and see exactly who should pay whom.</p></div>' +
                '</div>' +
                '<div class="np-empty sp-empty-page">' +
                '<span class="np-empty-icon"><i data-lucide="users"></i></span>' +
                '<h3>No groups yet</h3>' +
                '<p>Create your first group for roommates, a trip or a dinner. Add members, record who paid, and let Spendly sort out the rest.</p>' +
                '<button type="button" class="btn-primary np-btn" data-sp-new-group><i data-lucide="plus"></i> Create Your First Group</button>' +
                '</div>';
            return;
        }

        var data = computeGroup(group);
        main.innerHTML = '<div class="np-page-head sp-head">' +
            '<div><span class="np-eyebrow"><i data-lucide="hand-coins"></i> Split Expenses</span>' +
            '<h1 class="np-title">' + esc(group.name) + '</h1>' +
            '<p class="np-subtitle">' + plural(data.n, 'member') + ' \u00B7 ' + plural(data.count, 'expense') + ' \u00B7 Equal split, simple settlements.</p></div>' +
            '<div class="sp-head-actions">' +
            '<button type="button" class="btn-primary np-btn" id="sp-add-expense"><i data-lucide="plus"></i> Add Expense</button>' +
            '<button type="button" class="np-btn-quiet" id="sp-add-member"><i data-lucide="user-plus"></i> Add Member</button>' +
            '</div>' +
            '</div>' +
            '<section class="sp-section" aria-label="Group summary"><div class="np-stats-grid sp-stats">' + statsCards(data) + '</div></section>' +
            '<section class="sp-section" id="sp-settlements" aria-label="Settlement suggestions">' + settlementsCard(group, data) + '</section>' +
            '<section class="sp-section" id="sp-members" aria-label="Members and contributions">' + membersCard(group, data) + '</section>' +
            '<section class="sp-section" id="sp-history" aria-label="Expense history"></section>';

        renderHistory(group, data);
    }

    function renderAll() {
        if (!state.groups.some(function (g) { return g.id === state.activeGroupId; })) {
            state.activeGroupId = state.groups.length ? state.groups[0].id : null;
        }
        saveState();
        renderSidebar();
        renderMain();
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
        if (modal.id === 'sp-confirm-modal') ui.confirmAction = null;
        if (!document.querySelector('.np-modal:not([hidden])')) document.body.classList.remove('np-modal-open');
        if (lastFocus && document.contains(lastFocus) && typeof lastFocus.focus === 'function') {
            try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        }
        lastFocus = null;
    }

    /* ---------------- create group ---------------- */

    function renderDraftChips() {
        var wrap = $('#sp-group-chips');
        if (!wrap) return;
        if (!ui.draftMembers.length) {
            wrap.innerHTML = '<p class="sp-chip-empty">No members added yet. Add at least 2 people.</p>';
        } else {
            wrap.innerHTML = ui.draftMembers.map(function (m, i) {
                return '<span class="sp-chip"><span>' + esc(m.name) + '</span>' +
                    '<button type="button" data-sp-draft-remove="' + i + '" aria-label="Remove ' + esc(m.name) + '"><i data-lucide="x"></i></button></span>';
            }).join('');
        }
        refreshIcons();
    }

    function openGroupModal() {
        ui.draftMembers = [];
        var form = $('#sp-group-form');
        if (!form) return;
        form.reset();
        hideError('#sp-group-error');
        hideError('#sp-group-member-error');
        $('#sp-group-name').value = '';
        $('#sp-group-member-input').value = '';
        renderDraftChips();
        openModal($('#sp-group-modal'), $('#sp-group-name'));
    }

    function addDraftMember() {
        var input = $('#sp-group-member-input');
        if (!input) return;
        var raw = String(input.value || '').replace(/\s+/g, ' ').trim();
        if (!raw) { showError('#sp-group-member-error', 'Enter a member name.'); return; }
        if (raw.length > MAX_MEMBER_NAME) { showError('#sp-group-member-error', 'Member name must be ' + MAX_MEMBER_NAME + ' characters or fewer.'); return; }
        var lower = raw.toLowerCase();
        for (var i = 0; i < ui.draftMembers.length; i++) {
            if (ui.draftMembers[i].name.toLowerCase() === lower) {
                showError('#sp-group-member-error', raw + ' is already in the member list.');
                return;
            }
        }
        if (ui.draftMembers.length >= MAX_MEMBERS) {
            showError('#sp-group-member-error', 'A group can have up to ' + MAX_MEMBERS + ' members.');
            return;
        }
        hideError('#sp-group-member-error');
        ui.draftMembers.push({ id: uid('mem'), name: raw });
        input.value = '';
        renderDraftChips();
        try { input.focus(); } catch (e) { /* ignore */ }
    }

    function removeDraftMember(index) {
        if (isNaN(index) || index < 0 || index >= ui.draftMembers.length) return;
        ui.draftMembers.splice(index, 1);
        hideError('#sp-group-member-error');
        renderDraftChips();
    }

    function onGroupSubmit(event) {
        event.preventDefault();
        var name = cleanName($('#sp-group-name').value, MAX_GROUP_NAME + 1);
        if (!name) { showError('#sp-group-error', 'Enter a group name.'); return; }
        if (name.length > MAX_GROUP_NAME) { showError('#sp-group-error', 'Group name must be ' + MAX_GROUP_NAME + ' characters or fewer.'); return; }
        if (ui.draftMembers.length < 2) { showError('#sp-group-error', 'Add at least 2 members to create a group.'); return; }
        hideError('#sp-group-error');

        var group = {
            id: uid('grp'),
            name: name,
            members: ui.draftMembers.map(function (m) { return { id: uid('mem'), name: m.name }; }),
            expenses: [],
            payments: [],
            createdAt: Date.now()
        };
        state.groups.push(group);
        state.activeGroupId = group.id;
        ui.filterMember = 'all';
        ui.filterDate = '';
        saveState();
        closeModal($('#sp-group-modal'));
        renderAll();
        toast('Group created: ' + name + ' with ' + plural(group.members.length, 'member') + '. Add your first expense.', 'success');
    }

    /* ---------------- add member ---------------- */

    function openMemberModal() {
        var group = getActiveGroup();
        if (!group) return;
        var form = $('#sp-member-form');
        if (!form) return;
        form.reset();
        hideError('#sp-member-error');
        var sub = $('#sp-member-modal-sub');
        if (sub) sub.textContent = 'New members get an equal share of all ' + group.name + ' expenses. Each person can pay for different things.';
        openModal($('#sp-member-modal'), $('#sp-member-name'));
    }

    function onMemberSubmit(event) {
        event.preventDefault();
        var group = getActiveGroup();
        if (!group) return;
        var raw = String($('#sp-member-name').value || '').replace(/\s+/g, ' ').trim();
        if (!raw) { showError('#sp-member-error', 'Enter a member name.'); return; }
        if (raw.length > MAX_MEMBER_NAME) { showError('#sp-member-error', 'Member name must be ' + MAX_MEMBER_NAME + ' characters or fewer.'); return; }
        if (group.members.length >= MAX_MEMBERS) { showError('#sp-member-error', 'A group can have up to ' + MAX_MEMBERS + ' members.'); return; }
        var lower = raw.toLowerCase();
        for (var i = 0; i < group.members.length; i++) {
            if (group.members[i].name.toLowerCase() === lower) {
                showError('#sp-member-error', raw + ' is already in this group.');
                return;
            }
        }
        hideError('#sp-member-error');
        group.members.push({ id: uid('mem'), name: raw });
        saveState();
        closeModal($('#sp-member-modal'));
        renderAll();
        toast(raw + ' added to ' + group.name + '. Their equal share is now included.', 'success');
    }

    /* ---------------- add / edit expense ---------------- */

    function populatePayerSelect(group, selectedId) {
        var sel = $('#sp-expense-payer');
        if (!sel) return;
        var html = '<option value="">Select who paid</option>';
        group.members.forEach(function (m) {
            html += '<option value="' + esc(m.id) + '"' + (m.id === selectedId ? ' selected' : '') + '>' + esc(m.name) + '</option>';
        });
        sel.innerHTML = html;
        if (selectedId) sel.value = selectedId;
    }

    function openExpenseModal(expenseId) {
        var group = getActiveGroup();
        if (!group) return;
        var editing = null;
        if (expenseId) {
            editing = findExpense(group, expenseId);
            if (!editing) { toast('That expense no longer exists.', 'error'); renderAll(); return; }
        }
        var form = $('#sp-expense-form');
        if (!form) return;
        form.reset();
        hideError('#sp-expense-error');
        ui.pendingExpenseId = editing ? editing.id : null;
        populatePayerSelect(group, editing ? editing.payerId : '');

        var titleEl = $('#sp-expense-modal-title');
        if (titleEl) titleEl.textContent = editing ? 'Edit expense' : 'Add expense';
        var submitEl = $('#sp-expense-submit');
        if (submitEl) submitEl.innerHTML = '<i data-lucide="check"></i> ' + (editing ? 'Save Changes' : 'Add Expense');

        $('#sp-expense-title').value = editing ? editing.title : '';
        $('#sp-expense-amount').value = editing ? paiseToInput(editing.amountPaise) : '';
        $('#sp-expense-date').max = todayIso();
        $('#sp-expense-date').value = editing ? editing.date : todayIso();
        $('#sp-expense-note').value = editing ? (editing.note || '') : '';

        openModal($('#sp-expense-modal'), $('#sp-expense-title'));
        refreshIcons();
    }

    function onExpenseSubmit(event) {
        event.preventDefault();
        var group = getActiveGroup();
        if (!group) return;

        var title = cleanName($('#sp-expense-title').value, MAX_EXPENSE_TITLE + 1);
        if (!title) { showError('#sp-expense-error', 'Enter an expense title.'); return; }
        if (title.length > MAX_EXPENSE_TITLE) { showError('#sp-expense-error', 'Expense title must be ' + MAX_EXPENSE_TITLE + ' characters or fewer.'); return; }

        var amtRaw = String($('#sp-expense-amount').value || '').trim();
        if (!amtRaw) { showError('#sp-expense-error', 'Enter an amount greater than \u20B90.'); return; }
        if (!/^\d+(\.\d{1,2})?$/.test(amtRaw)) { showError('#sp-expense-error', 'Enter a valid amount with up to 2 decimal places.'); return; }
        var amountPaise = Math.round(Number(amtRaw) * 100);
        if (!isFinite(amountPaise) || amountPaise <= 0) { showError('#sp-expense-error', 'Enter an amount greater than \u20B90.'); return; }
        if (amountPaise > MAX_AMOUNT_PAISE) { showError('#sp-expense-error', 'Expense amount is too large.'); return; }

        var payerId = $('#sp-expense-payer').value;
        if (!payerId || !findMember(group, payerId)) { showError('#sp-expense-error', 'Choose who paid for this expense.'); return; }

        var date = String($('#sp-expense-date').value || '').trim();
        if (!isIsoKey(date)) { showError('#sp-expense-error', 'Choose a valid expense date.'); return; }
        if (date > todayIso()) { showError('#sp-expense-error', 'Expense date cannot be in the future.'); return; }

        var note = String($('#sp-expense-note').value || '').replace(/[ \t]+$/gm, '').trim();
        if (note.length > MAX_NOTE) { showError('#sp-expense-error', 'Description must be ' + MAX_NOTE + ' characters or fewer.'); return; }

        hideError('#sp-expense-error');
        var payer = findMember(group, payerId);
        var editing = ui.pendingExpenseId ? findExpense(group, ui.pendingExpenseId) : null;

        if (editing) {
            editing.title = title;
            editing.amountPaise = amountPaise;
            editing.payerId = payerId;
            editing.date = date;
            editing.note = note;
        } else {
            group.expenses.push({
                id: uid('exp'),
                title: title,
                amountPaise: amountPaise,
                payerId: payerId,
                date: date,
                note: note,
                createdAt: Date.now()
            });
        }

        ui.pendingExpenseId = null;
        ui.filterMember = 'all';
        ui.filterDate = '';
        saveState();
        closeModal($('#sp-expense-modal'));
        renderAll();
        toast((editing ? 'Expense updated: ' : 'Expense added: ') + title + ' ' + money(amountPaise) + (editing ? '.' : ' paid by ' + payer.name + '.'), 'success');
    }

    /* ---------------- confirm dialog ---------------- */

    function openConfirm(opts) {
        var modal = $('#sp-confirm-modal');
        if (!modal) return;
        $('#sp-confirm-title').textContent = opts.title;
        $('#sp-confirm-text').textContent = opts.text;
        $('#sp-confirm-ok').innerHTML = '<i data-lucide="' + (opts.icon || 'trash-2') + '"></i> ' + esc(opts.okLabel || 'Confirm');
        ui.confirmAction = opts.onOk || null;
        openModal(modal, $('#sp-confirm-cancel'));
        refreshIcons();
    }

    function runConfirm() {
        var action = ui.confirmAction;
        ui.confirmAction = null;
        closeModal($('#sp-confirm-modal'));
        if (typeof action === 'function') action();
    }

    function askDeleteExpense(expenseId) {
        var group = getActiveGroup();
        if (!group) return;
        var exp = findExpense(group, expenseId);
        if (!exp) { toast('That expense no longer exists.', 'error'); renderAll(); return; }
        var payer = findMember(group, exp.payerId);
        openConfirm({
            title: 'Delete expense?',
            text: 'Delete "' + exp.title + '" (' + money(exp.amountPaise) + ') paid by ' + (payer ? payer.name : 'a removed member') + '? This will update everyone\'s balance and cannot be undone.',
            okLabel: 'Delete Expense',
            icon: 'trash-2',
            onOk: function () {
                group.expenses = group.expenses.filter(function (e) { return e.id !== expenseId; });
                saveState();
                renderAll();
                toast('Expense deleted: ' + exp.title + '. Balances and settlements are updated.', 'success');
            }
        });
    }

    function askRemoveMember(memberId) {
        var group = getActiveGroup();
        if (!group) return;
        var member = findMember(group, memberId);
        if (!member) return;
        if (group.members.length <= 1) {
            toast('A group needs at least one member. Add another member first.', 'info');
            return;
        }

        var paidList = group.expenses.filter(function (e) { return e.payerId === memberId; });
        var paidTotal = 0;
        paidList.forEach(function (e) { paidTotal += e.amountPaise; });
        var linkedPayments = group.payments.filter(function (p) { return p.fromId === memberId || p.toId === memberId; });

        var text = 'Remove ' + member.name + ' from ' + group.name + '?';
        if (paidList.length) {
            text += ' Their ' + plural(paidList.length, 'expense') + ' worth ' + money(paidTotal) + ' will be deleted.';
        }
        if (linkedPayments.length) {
            text += ' ' + plural(linkedPayments.length, 'completed settlement') + ' involving them will be reversed.';
        }
        text += ' This updates everyone\'s balance.';

        openConfirm({
            title: 'Remove member?',
            text: text,
            okLabel: 'Remove Member',
            icon: 'user-minus',
            onOk: function () {
                group.members = group.members.filter(function (m) { return m.id !== memberId; });
                group.expenses = group.expenses.filter(function (e) { return e.payerId !== memberId; });
                group.payments = group.payments.filter(function (p) { return p.fromId !== memberId && p.toId !== memberId; });
                if (ui.filterMember === memberId) ui.filterMember = 'all';
                ui.pendingExpenseId = null;
                saveState();
                renderAll();
                toast(member.name + ' removed from ' + group.name + '. Balances are updated.', 'success');
            }
        });
    }

    /* ---------------- settlements ---------------- */

    function markPaid(fromId, toId) {
        var group = getActiveGroup();
        if (!group) return;
        var data = computeGroup(group);
        var match = null;
        for (var i = 0; i < data.pending.length; i++) {
            if (data.pending[i].fromId === fromId && data.pending[i].toId === toId) { match = data.pending[i]; break; }
        }
        if (!match) {
            toast('That settlement changed. The list is now up to date.', 'warning');
            renderAll();
            return;
        }
        var from = data.byId[fromId];
        var to = data.byId[toId];
        group.payments.push({
            id: uid('pay'),
            fromId: fromId,
            toId: toId,
            amountPaise: match.amountPaise,
            paidAt: Date.now()
        });
        saveState();
        var after = computeGroup(group);
        renderAll();
        toast('Settlement recorded: ' + from.name + ' paid ' + to.name + ' ' + money(match.amountPaise) + '.', 'success');
        if (after.count > 0 && after.pending.length === 0) {
            toast('All balances are settled!', 'success');
        }
    }

    function undoPayment(paymentId) {
        var group = getActiveGroup();
        if (!group) return;
        var before = group.payments.length;
        group.payments = group.payments.filter(function (p) { return p.id !== paymentId; });
        if (group.payments.length === before) return;
        saveState();
        renderAll();
        toast('Settlement moved back to pending.', 'info');
    }

    /* ---------------- filters ---------------- */

    function onFilterChange(event) {
        var t = event.target;
        if (!t || (t.id !== 'sp-filter-member' && t.id !== 'sp-filter-date')) return;
        var group = getActiveGroup();
        if (!group) return;
        var sel = $('#sp-filter-member');
        var dateEl = $('#sp-filter-date');
        ui.filterMember = sel ? sel.value : 'all';
        if (ui.filterMember !== 'all' && !findMember(group, ui.filterMember)) ui.filterMember = 'all';
        ui.filterDate = dateEl ? String(dateEl.value || '') : '';
        if (ui.filterDate && !isIsoKey(ui.filterDate)) ui.filterDate = '';
        renderHistory(group, computeGroup(group), t.id);
        refreshIcons();
    }

    function clearFilters() {
        var group = getActiveGroup();
        if (!group) return;
        ui.filterMember = 'all';
        ui.filterDate = '';
        renderHistory(group, computeGroup(group));
        refreshIcons();
    }

    function switchGroup(id) {
        if (!state.groups.some(function (g) { return g.id === id; })) return;
        if (state.activeGroupId === id) return;
        state.activeGroupId = id;
        ui.filterMember = 'all';
        ui.filterDate = '';
        ui.pendingExpenseId = null;
        saveState();
        renderAll();
    }

    /* ---------------- events ---------------- */

    function bindEvents() {
        document.addEventListener('click', function (event) {
            var t = event.target;
            if (!(t instanceof Element)) return;

            if (t.closest('#sp-new-group') || t.closest('[data-sp-new-group]')) { openGroupModal(); return; }

            var groupBtn = t.closest('[data-sp-group]');
            if (groupBtn) { switchGroup(groupBtn.getAttribute('data-sp-group')); return; }

            if (t.closest('#sp-add-expense') || t.closest('[data-sp-add-expense]')) { openExpenseModal(null); return; }
            if (t.closest('#sp-add-member') || t.closest('[data-sp-add-member]')) { openMemberModal(); return; }

            var editBtn = t.closest('[data-sp-edit-expense]');
            if (editBtn) { openExpenseModal(editBtn.getAttribute('data-sp-edit-expense')); return; }

            var delBtn = t.closest('[data-sp-delete-expense]');
            if (delBtn) { askDeleteExpense(delBtn.getAttribute('data-sp-delete-expense')); return; }

            var removeBtn = t.closest('[data-sp-remove-member]');
            if (removeBtn) { askRemoveMember(removeBtn.getAttribute('data-sp-remove-member')); return; }

            var payBtn = t.closest('[data-sp-pay-from]');
            if (payBtn) {
                markPaid(payBtn.getAttribute('data-sp-pay-from'), payBtn.getAttribute('data-sp-pay-to'));
                return;
            }

            var undoBtn = t.closest('[data-sp-undo]');
            if (undoBtn) { undoPayment(undoBtn.getAttribute('data-sp-undo')); return; }

            if (t.closest('#sp-group-member-add')) { addDraftMember(); return; }

            var draftRemove = t.closest('[data-sp-draft-remove]');
            if (draftRemove) { removeDraftMember(Number(draftRemove.getAttribute('data-sp-draft-remove'))); return; }

            if (t.closest('#sp-clear-filters') || t.closest('[data-sp-clear-filters]')) { clearFilters(); return; }

            if (t.closest('#sp-confirm-ok')) { runConfirm(); return; }

            var closeBtn = t.closest('[data-close-modal]');
            if (closeBtn) {
                var modalToClose = closeBtn.closest('.np-modal');
                if (modalToClose) closeModal(modalToClose);
                return;
            }

            var backdrop = t.closest('.np-modal');
            if (backdrop && t === backdrop) closeModal(backdrop);
        });

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') {
                var open = $all('.np-modal').filter(function (m) { return !m.hidden; });
                if (open.length) closeModal(open[open.length - 1]);
                return;
            }
            if (event.key === 'Enter' && event.target && event.target.id === 'sp-group-member-input') {
                event.preventDefault();
                addDraftMember();
            }
        });

        document.addEventListener('change', onFilterChange);

        var groupMemberInput = $('#sp-group-member-input');
        if (groupMemberInput) {
            groupMemberInput.addEventListener('input', function () { hideError('#sp-group-member-error'); });
        }

        $('#sp-group-form').addEventListener('submit', onGroupSubmit);
        $('#sp-member-form').addEventListener('submit', onMemberSubmit);
        $('#sp-expense-form').addEventListener('submit', onExpenseSubmit);
    }

    function init() {
        state = loadState();
        saveState();
        bindEvents();
        renderAll();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
