/* 첫직장컨닝 계산기 (2026년 기준).
   요율·기준이 바뀌면 아래 R 값만 고친다. */
(function () {
  var R = {
    year: 2026,
    pension: 0.0475,            // 국민연금 근로자 부담 (총 9.5%)
    pensionMin: 410000,         // 기준소득월액 하한 (2026.7~2027.6)
    pensionMax: 6590000,        // 기준소득월액 상한 (2026.7~2027.6)
    health: 0.03595,            // 건강보험 근로자 부담 (총 7.19%)
    care: 0.9448 / 7.19,        // 장기요양 = 건강보험료 × (0.9448% / 7.19%)
    employ: 0.009,              // 고용보험 근로자 부담
    minWage: 10320,             // 2026 최저임금 (시간)
    ubMax: 68100,               // 구직급여 1일 상한 (2026.1.1 이후 이직자)
    ubMinRate: 0.8              // 구직급여 하한 = 최저임금 × 80% × 1일 소정근로시간(최대 8)
  };

  function $(id) { return document.getElementById(id); }
  function num(id) {
    var el = $(id);
    if (!el) return 0;
    var v = parseFloat(String(el.value).replace(/[^\d.]/g, ''));
    return isNaN(v) ? 0 : v;
  }
  function won(n) { return Math.round(n).toLocaleString('ko-KR') + '원'; }
  function floor10(n) { return Math.floor(Math.round(n * 100) / 1000) * 10; }  // 부동소수 오차(25199.999…) 보정
  function rows(list) {
    return '<table class="rows"><tbody>' + list.map(function (r) {
      return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function bind(form, fn) {
    if (!form) return;
    form.addEventListener('input', fn);
    form.addEventListener('change', fn);
    fn();
  }
  // 숫자 입력칸에 천 단위 쉼표
  Array.prototype.forEach.call(document.querySelectorAll('.calc input[data-money]'), function (el) {
    el.addEventListener('input', function () {
      var raw = el.value.replace(/[^\d]/g, '');
      el.value = raw ? Number(raw).toLocaleString('ko-KR') : '';
    });
  });

  /* ── 소득세 (근로소득 간이세액 추정) ───────────────────────── */
  function earnedDeduction(t) {
    var d;
    if (t <= 5e6) d = t * 0.7;
    else if (t <= 15e6) d = 3.5e6 + (t - 5e6) * 0.4;
    else if (t <= 45e6) d = 7.5e6 + (t - 15e6) * 0.15;
    else if (t <= 1e8) d = 12e6 + (t - 45e6) * 0.05;
    else d = 14.75e6 + (t - 1e8) * 0.02;
    return Math.min(d, 2e7);
  }
  // 간이세액표 작성 기준의 '특별소득공제 등' (공제대상가족 수별)
  function specialDeduction(t, fam) {
    var base = fam >= 3 ? 5e6 : fam === 2 ? 3.6e6 : 3.1e6;
    var d;
    if (fam >= 3) {
      if (t <= 3e7) d = base + t * 0.07;
      else if (t <= 4.5e7) d = base + t * 0.07 - (t - 3e7) * 0.05;
      else if (t <= 7e7) d = base + t * 0.05;
      else if (t <= 1.2e8) d = base + t * 0.03;
      else d = base + t * 0.03;
      if (t > 4e7) d += (t - 4e7) * 0.04;
    } else {
      var hi = fam === 2 ? [0.02, 0.01] : [0.015, 0.005];
      if (t <= 3e7) d = base + t * 0.04;
      else if (t <= 4.5e7) d = base + t * 0.04 - (t - 3e7) * 0.05;
      else if (t <= 7e7) d = base + t * hi[0];
      else d = base + t * hi[1];
    }
    return Math.max(d, 0);
  }
  function basicTax(x) {
    var b = [[14e6, 0.06, 0], [5e7, 0.15, 1.26e6], [8.8e7, 0.24, 5.76e6], [1.5e8, 0.35, 15.44e6],
      [3e8, 0.38, 19.94e6], [5e8, 0.40, 25.94e6], [1e9, 0.42, 35.94e6], [Infinity, 0.45, 65.94e6]];
    for (var i = 0; i < b.length; i++) if (x <= b[i][0]) return Math.max(x * b[i][1] - b[i][2], 0);
  }
  function earnedTaxCredit(tax, t) {
    var c = tax <= 1.3e6 ? tax * 0.55 : 715000 + (tax - 1.3e6) * 0.3;
    var lim;
    if (t <= 3.3e7) lim = 740000;
    else if (t <= 7e7) lim = Math.max(740000 - (t - 3.3e7) * 0.008, 660000);
    else if (t <= 1.2e8) lim = Math.max(660000 - (t - 7e7) * 0.5, 500000);
    else lim = Math.max(500000 - (t - 1.2e8) * 0.5, 200000);
    return Math.min(c, lim);
  }
  function childCredit(kids) {   // 간이세액표의 8~20세 자녀 월 공제액
    if (kids <= 0) return 0;
    if (kids === 1) return 20830;
    if (kids === 2) return 45830;
    return 45830 + (kids - 2) * 33330;
  }
  function monthlyIncomeTax(taxable, fam, kids) {
    var t = taxable * 12;
    var pensionYear = Math.min(Math.max(taxable, R.pensionMin), R.pensionMax) * R.pension * 12;
    var base = t - earnedDeduction(t) - 1.5e6 * fam - pensionYear - specialDeduction(t, fam);
    var tax = basicTax(Math.max(base, 0));
    tax = Math.max(tax - earnedTaxCredit(tax, t), 0);
    var m = floor10(tax / 12 - childCredit(kids));
    return Math.max(m, 0);
  }
  function deductions(monthly, nontax, fam, kids) {
    var taxable = Math.max(monthly - nontax, 0);
    var p = floor10(Math.min(Math.max(taxable, R.pensionMin), R.pensionMax) * R.pension);
    if (taxable === 0) p = 0;
    var h = floor10(taxable * R.health);
    var c = floor10(h * R.care);
    var e = floor10(taxable * R.employ);
    var it = monthlyIncomeTax(taxable, fam, kids);
    var lt = floor10(it * 0.1);
    return { taxable: taxable, p: p, h: h, c: c, e: e, it: it, lt: lt, total: p + h + c + e + it + lt };
  }

  /* ── 1. 실수령액 ────────────────────────────────────────── */
  (function () {
    var f = $('calc-takehome');
    if (!f) return;
    var mode = 'year';
    Array.prototype.forEach.call(f.querySelectorAll('.seg button'), function (b) {
      b.addEventListener('click', function () {
        mode = b.dataset.mode;
        Array.prototype.forEach.call(f.querySelectorAll('.seg button'), function (x) { x.classList.toggle('is-on', x === b); });
        $('th-pay-label').textContent = mode === 'year' ? '연봉 (세전, 퇴직금 제외)' : '월급 (세전)';
        run();
      });
    });
    function run() {
      var pay = num('th-pay');
      var monthly = mode === 'year' ? pay / 12 : pay;
      var nontax = num('th-nontax');
      var fam = Math.max(1, Math.round(num('th-fam')) || 1);
      var kids = Math.round(num('th-kids'));
      if (!monthly) { $('th-out').innerHTML = '<p class="note">금액을 입력하면 바로 계산됩니다.</p>'; return; }
      var d = deductions(monthly, nontax, fam, kids);
      var net = monthly - d.total;
      $('th-out').innerHTML =
        '<p class="big">' + won(net) + '<small>한 달 예상 실수령액</small></p>' +
        '<p class="note">연 환산 ' + won(net * 12) + ' · 공제 합계 월 ' + won(d.total) + '</p>' +
        rows([
          ['세전 월급', won(monthly)],
          ['국민연금 (4.75%)', won(d.p)],
          ['건강보험 (3.595%)', won(d.h)],
          ['장기요양보험 (건강보험료의 13.14%)', won(d.c)],
          ['고용보험 (0.9%)', won(d.e)],
          ['소득세 (간이세액 추정)', won(d.it)],
          ['지방소득세 (소득세의 10%)', won(d.lt)]
        ]) +
        (monthly < R.minWage * 209 && mode === 'month' ? '<p class="warn">입력한 월급이 2026년 최저임금 월 환산액(209시간 기준 ' + won(R.minWage * 209) + ')보다 적습니다.</p>' : '');
    }
    bind(f, run);
  })();

  /* ── 2. 연봉·월급·시급 환산 ─────────────────────────────── */
  (function () {
    var f = $('calc-convert');
    if (!f) return;
    function run() {
      var kind = $('cv-kind').value;
      var v = num('cv-amount');
      var hours = num('cv-hours') || 209;
      var year, month, hour;
      if (kind === 'year') { year = v; month = v / 12; hour = month / hours; }
      else if (kind === 'month') { month = v; year = v * 12; hour = v / hours; }
      else { hour = v; month = v * hours; year = month * 12; }
      if (!v) { $('cv-out').innerHTML = '<p class="note">금액을 입력하면 바로 계산됩니다.</p>'; return; }
      $('cv-out').innerHTML = rows([
        ['연봉', '<b>' + won(year) + '</b>'],
        ['월급', '<b>' + won(month) + '</b>'],
        ['시급 (월 ' + hours + '시간 기준)', '<b>' + won(hour) + '</b>']
      ]) + (hour < R.minWage ? '<p class="warn">2026년 최저임금 시급 ' + won(R.minWage) + '보다 낮습니다. 수습 3개월 감액(90%)이나 근로시간 설정을 확인해 보세요.</p>' : '<p class="note">2026년 최저임금 ' + won(R.minWage) + ' 이상입니다.</p>');
    }
    bind(f, run);
  })();

  /* ── 3. 퇴직금 ─────────────────────────────────────────── */
  (function () {
    var f = $('calc-severance');
    if (!f) return;
    function d(id) { var v = $(id).value; return v ? new Date(v + 'T00:00:00') : null; }
    function run() {
      var s = d('sv-start'), e = d('sv-end');
      var pay = num('sv-pay'), bonus = num('sv-bonus'), leave = num('sv-leave');
      if (!s || !e || !pay) { $('sv-out').innerHTML = '<p class="note">입사일, 마지막 근무일, 월급을 넣으면 계산됩니다.</p>'; return; }
      var quit = new Date(e.getTime()); quit.setDate(quit.getDate() + 1);    // 퇴직일 = 마지막 근무일 다음 날
      var days = Math.round((quit - s) / 864e5);
      if (days <= 0) { $('sv-out').innerHTML = '<p class="warn">날짜를 다시 확인해 주세요.</p>'; return; }
      var from = new Date(quit.getTime()); from.setMonth(from.getMonth() - 3);
      var period = Math.round((quit - from) / 864e5);
      var wage3 = pay * 3 + bonus * 3 / 12 + leave * 3 / 12;
      var avg = wage3 / period;
      var sev = avg * 30 * days / 365;
      var html = '<p class="big">' + won(sev) + '<small>예상 퇴직금 (세전)</small></p>' + rows([
        ['재직일수', days.toLocaleString('ko-KR') + '일'],
        ['퇴직 전 3개월 일수', period + '일'],
        ['3개월 임금 총액 (상여·연차수당 3/12 포함)', won(wage3)],
        ['1일 평균임금', won(avg)]
      ]);
      if (days < 365) html += '<p class="warn">계속근로기간이 1년 미만이면 법정 퇴직금이 생기지 않습니다.</p>';
      $('sv-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 4. 실업급여 ───────────────────────────────────────── */
  (function () {
    var f = $('calc-ub');
    if (!f) return;
    var TABLE = { under50: [120, 150, 180, 210, 240], over50: [120, 180, 210, 240, 270] };
    function run() {
      var pay = num('ub-pay');
      var hours = Math.min(num('ub-hours') || 8, 8);
      var age = $('ub-age').value;
      var span = Number($('ub-span').value);
      if (!pay) { $('ub-out').innerHTML = '<p class="note">퇴직 전 월급을 넣으면 계산됩니다.</p>'; return; }
      var avg = pay * 3 / 91;  // 퇴직 전 3개월(약 91일) 기준 1일 평균임금
      var raw = avg * 0.6;
      var min = R.minWage * R.ubMinRate * hours;
      var daily = Math.min(Math.max(raw, min), R.ubMax);
      var n = TABLE[age][span];
      var why = raw > R.ubMax ? ' (상한액 적용)' : raw < min ? ' (하한액 적용)' : '';
      $('ub-out').innerHTML = '<p class="big">' + won(daily * n) + '<small>총 예상 수급액</small></p>' + rows([
        ['1일 구직급여' + why, won(daily)],
        ['받을 수 있는 날 (소정급여일수)', n + '일'],
        ['한 달(30일) 기준', won(daily * 30)],
        ['2026년 1일 상한 / 하한', won(R.ubMax) + ' / ' + won(min)]
      ]);
    }
    bind(f, run);
  })();

  /* ── 5. 연차 ───────────────────────────────────────────── */
  (function () {
    var f = $('calc-leave');
    if (!f) return;
    function run() {
      var sv = $('lv-start').value, bv = $('lv-base').value;
      if (!sv) { $('lv-out').innerHTML = '<p class="note">입사일을 넣으면 계산됩니다.</p>'; return; }
      var s = new Date(sv + 'T00:00:00');
      var b = bv ? new Date(bv + 'T00:00:00') : new Date();
      var months = (b.getFullYear() - s.getFullYear()) * 12 + (b.getMonth() - s.getMonth()) - (b.getDate() < s.getDate() ? 1 : 0);
      if (months < 0) { $('lv-out').innerHTML = '<p class="warn">기준일이 입사일보다 빠릅니다.</p>'; return; }
      var years = Math.floor(months / 12), html;
      if (years < 1) {
        var n = Math.min(months, 11);
        html = '<p class="big">' + n + '일<small>지금까지 생긴 연차 (1년 미만, 매달 1일)</small></p>' +
          '<p class="note">입사 1년이 될 때까지 한 달 개근할 때마다 1일씩, 최대 11일이 생깁니다. 1년을 채우고 출근율이 80% 이상이면 15일이 새로 생깁니다.</p>';
      } else {
        var add = Math.floor((years - 1) / 2);
        var total = Math.min(15 + add, 25);
        html = '<p class="big">' + total + '일<small>올해 연차 (근속 ' + years + '년차 기준)</small></p>' +
          rows([['기본 연차', '15일'], ['근속 가산 (2년마다 1일, 최대 25일)', add + '일']]) +
          '<p class="note">직전 1년 출근율이 80% 이상일 때 기준입니다. 회계연도(1월 1일) 기준으로 주는 회사는 숫자가 다를 수 있습니다.</p>';
      }
      $('lv-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 6. 주휴수당 ───────────────────────────────────────── */
  (function () {
    var f = $('calc-weekly');
    if (!f) return;
    function run() {
      var wage = num('wk-wage') || R.minWage;
      var h = num('wk-hours');
      if (!h) { $('wk-out').innerHTML = '<p class="note">일주일 근무시간을 넣으면 계산됩니다.</p>'; return; }
      if (h < 15) { $('wk-out').innerHTML = '<p class="big">0원<small>주 15시간 미만</small></p><p class="note">1주 소정근로시간이 15시간 미만이면 주휴수당이 없습니다.</p>'; return; }
      var hol = Math.min(h / 40 * 8, 8);
      var pay = hol * wage;
      $('wk-out').innerHTML = '<p class="big">' + won(pay) + '<small>1주 주휴수당</small></p>' + rows([
        ['주휴시간', (Math.round(hol * 100) / 100) + '시간'],
        ['한 달 (4.345주) 주휴수당', won(pay * 4.345)],
        ['주휴 포함 1주 총급여', won(h * wage + pay)]
      ]) + '<p class="note">약속한 근무일을 모두 출근하고 다음 주에도 근무가 예정되어 있을 때 받을 수 있습니다.</p>';
    }
    bind(f, run);
  })();
  /* ── 22. 야근·휴일·야간 수당 ─────────────────────────────── */
  (function () {
    var f = $('calc-overtime');
    if (!f) return;
    function run() {
      var base = num('ot-base');
      var monthly = $('ot-type').value === 'month';
      var wage = monthly ? base / 209 : base;
      var small = $('ot-size').value === 'small';
      var ext = num('ot-ext'), night = num('ot-night'), hol = num('ot-hol'), hol8 = num('ot-hol8');
      if (!wage) { $('ot-out').innerHTML = '<p class="note">시급이나 월 통상임금을 넣으면 계산됩니다.</p>'; return; }
      var r = small
        ? [ext * wage, 0, hol * wage, hol8 * wage]
        : [ext * wage * 1.5, night * wage * 0.5, hol * wage * 1.5, hol8 * wage * 2];
      var total = r[0] + r[1] + r[2] + r[3];
      var list = [];
      if (monthly) list.push(['통상시급 (월급 ÷ 209시간)', won(wage)]);
      list.push(['연장근로 ' + ext + '시간' + (small ? ' (× 1배)' : ' (× 1.5배)'), won(r[0])]);
      list.push(['야간 가산 ' + night + '시간' + (small ? ' (적용 안 됨)' : ' (× 0.5배)'), won(r[1])]);
      list.push(['휴일근로 8시간 이내 ' + hol + '시간' + (small ? ' (× 1배)' : ' (× 1.5배)'), won(r[2])]);
      list.push(['휴일근로 8시간 초과 ' + hol8 + '시간' + (small ? ' (× 1배)' : ' (× 2배)'), won(r[3])]);
      var note = small
        ? '상시 4명 이하 사업장은 연장·야간·휴일 가산(50%)이 적용되지 않아, 일한 시간만큼 시급으로 계산했습니다.'
        : '야간 시간은 이미 근무시간으로 시급을 받는다고 보고 가산분 50%만 더했습니다. 연장·휴일 시간과 겹쳐도 야간 칸에 모두 넣으세요.';
      $('ot-out').innerHTML = '<p class="big">' + won(total) + '<small>' + (small ? '연장·휴일 근무 임금' : '연장·야간·휴일 수당') + '</small></p>' + rows(list) + '<p class="note">' + note + '</p>';
    }
    bind(f, run);
  })();

  /* ── 23. 연차수당 ─────────────────────────────────────── */
  (function () {
    var f = $('calc-leave-pay');
    if (!f) return;
    function run() {
      var base = num('lvp-base'), hours = num('lvp-hours') || 8, days = num('lvp-days');
      var monthly = $('lvp-type').value === 'month';
      var wage = monthly ? base / 209 : base;
      if (!wage || !days) { $('lvp-out').innerHTML = '<p class="note">월급(또는 시급)과 남은 연차 일수를 넣으면 계산됩니다.</p>'; return; }
      var daily = wage * hours, total = daily * days;
      var list = [];
      if (monthly) list.push(['통상시급 (월급 ÷ 209시간)', won(wage)]);
      list.push(['1일 통상임금 (× ' + hours + '시간)', won(daily)]);
      list.push(['남은 연차', days + '일']);
      var promo = $('lvp-promo').value === 'yes';
      var note = promo
        ? '회사가 법에서 정한 서면 촉진을 두 번 했다면 남은 연차는 수당 없이 사라질 수 있습니다. 다만 퇴사로 못 쓴 연차는 수당으로 정산됩니다.'
        : '세전 금액입니다. 소득세와 4대보험이 붙어 실제 입금액은 조금 줄어듭니다.';
      $('lvp-out').innerHTML = '<p class="big">' + won(total) + '<small>연차수당 (세전)</small></p>' + rows(list) + '<p class="note">' + note + '</p>';
    }
    bind(f, run);
  })();

  /* ── 7. 자동차 할부 ────────────────────────────────────── */
  function monthlyPay(principal, ratePct, months) {
    var r = ratePct / 100 / 12;
    if (months <= 0) return 0;
    if (r === 0) return principal / months;
    return principal * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1);
  }
  (function () {
    var f = $('calc-carloan');
    if (!f) return;
    function run() {
      var price = num('cl-price'), down = num('cl-down'), rate = num('cl-rate'), months = Math.round(num('cl-months'));
      var principal = Math.max(price - down, 0);
      if (!price || !months) { $('cl-out').innerHTML = '<p class="note">차량 가격과 할부 기간을 넣으면 계산됩니다.</p>'; return; }
      var m = monthlyPay(principal, rate, months);
      var interest = m * months - principal;
      $('cl-out').innerHTML = '<p class="big">' + won(m) + '<small>한 달 할부금 (원리금균등)</small></p>' + rows([
        ['할부 원금 (차량 가격 − 선수금)', won(principal)],
        ['총 이자', won(interest)],
        ['총 납입액 (선수금 포함)', won(down + m * months)],
        ['차량 가격 대비 이자 비율', (principal ? Math.round(interest / price * 1000) / 10 : 0) + '%']
      ]) + '<p class="note">취득세·보험료·탁송료는 포함되지 않은 금액입니다.</p>';
    }
    bind(f, run);
  })();

  /* ── 8. 할부·리스·장기렌트 총비용 비교 ─────────────────── */
  (function () {
    var f = $('calc-carcompare');
    if (!f) return;
    function run() {
      var price = num('cc-price'), months = Math.round(num('cc-months')) || 48, years = months / 12;
      var rate = num('cc-rate'), down = num('cc-down'), ins = num('cc-ins');
      var lease = num('cc-lease'), rent = num('cc-rent'), resid = num('cc-resid') / 100;
      if (!price) { $('cc-out').innerHTML = '<p class="note">차량 가격을 넣으면 계산됩니다.</p>'; return; }
      var tax = Math.round(price / 1.1 * 0.07);   // 비영업용 승용차 취득세 7% (부가세 제외 가격 기준, 추정)
      var loanM = monthlyPay(Math.max(price - down, 0), rate, months);
      var loanOut = down + loanM * months + tax + ins * years;
      var value = price * resid;
      var leaseOut = lease * months + ins * years;
      var rentOut = rent * months;
      function line(name, out, note) { return '<tr><td>' + name + '<span class="hint">' + note + '</span></td><td>' + won(out) + '</td></tr>'; }
      var html = '<table class="rows"><tbody>' +
        line('할부 (내 차)', loanOut, '선수금 + 할부금 + 취득세 + 보험료') +
        line('할부 − 기간 끝 차량 가치', loanOut - value, '차를 팔면 돌려받는 돈(잔존가치 ' + Math.round(resid * 100) + '%)을 뺀 실제 비용') +
        (lease ? line('리스 (반납 기준)', leaseOut, '월 리스료 + 보험료 (보험은 본인 가입)') : '') +
        (rent ? line('장기렌트 (반납 기준)', rentOut, '월 대여료 (보험·세금 포함)') : '') +
        '</tbody></table>';
      html += '<p class="note">' + months + '개월 기준. 리스·렌트의 보증금·선납금, 정비 포함 여부, 약정 주행거리 초과 요금은 견적마다 달라 넣지 않았습니다. 실제 견적서 금액으로 바꿔 넣어 비교하세요.</p>';
      $('cc-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 9. 연봉별 적정 차량 가격 ─────────────────────────── */
  (function () {
    var f = $('calc-carbudget');
    if (!f) return;
    function run() {
      var salary = num('cb-salary'), cash = num('cb-cash'), other = num('cb-other');
      if (!salary) { $('cb-out').innerHTML = '<p class="note">연봉을 넣으면 계산됩니다.</p>'; return; }
      var d = deductions(salary / 12, 200000, 1, 0);
      var net = salary / 12 - d.total;
      var carMonthly = net * 0.15 - other;         // 차에 쓰는 돈(할부+보험+기름값+주차) 월 실수령의 15% 이내
      var running = 250000;                          // 보험·유류·주차 등 월 유지비 가정
      var payCap = Math.max(carMonthly - running, 0);
      var loanable = payCap * 48;                    // 금리 무시 48개월 단순 계산
      var byRule = salary * 0.5;
      var byCash = cash + loanable;
      var pick = Math.min(byRule, byCash);
      $('cb-out').innerHTML = '<p class="big">' + won(Math.floor(pick / 1e6) * 1e6) + '<small>이하 차량을 권장</small></p>' + rows([
        ['월 예상 실수령액', won(net)],
        ['차에 쓸 수 있는 돈 (실수령의 15% − 다른 대출 상환액)', won(Math.max(carMonthly, 0))],
        ['그중 할부에 쓸 수 있는 돈 (유지비 월 25만원 가정)', won(payCap)],
        ['기준 ① 연봉의 50%', won(byRule)],
        ['기준 ② 모은 돈 + 48개월 할부 가능액', won(byCash)]
      ]) + '<p class="note">두 기준 중 낮은 금액을 권장 상한으로 보여 줍니다. 개인 재무 관리에서 흔히 쓰이는 어림 기준이며, 정답은 아닙니다.</p>';
    }
    bind(f, run);
  })();
  /* ── 10. 자동차 취득세 ───────────────────────────────── */
  (function () {
    var f = $('calc-acqtax');
    if (!f) return;
    // 지방세법 제12조, 지방세특례제한법 제66조·제67조 (2026.11 시행 기준)
    var TYPES = {
      car:    { name: '일반 승용차', rate: 0.07, cut: 0 },
      hybrid: { name: '하이브리드', rate: 0.07, cut: 0, note: '하이브리드 감면은 2024년 12월 31일에 끝나 일반 승용차와 같습니다.' },
      light:  { name: '경차', rate: 0.04, cut: 750000, until: '2027-12-31', note: '취득일부터 1년 안에 영업용으로 쓰면 감면액을 다시 냅니다.' },
      ev:     { name: '전기차', rate: 0.07, cut: 1400000, until: '2026-12-31', note: '보조금 반영 여부에 따라 견적서 금액과 다를 수 있습니다.' },
      h2:     { name: '수소전기차', rate: 0.07, cut: 1400000, until: '2027-12-31' }
    };
    function run() {
      var price = num('at-price'), kind = $('at-kind').value, t = TYPES[$('at-type').value];
      if (!price) { $('at-out').innerHTML = '<p class="note">차량 가격을 넣으면 계산됩니다.</p>'; return; }
      var base = kind === 'new' ? Math.round(price / 1.1) : price;
      var tax = Math.floor(base * t.rate / 10) * 10;
      var expired = t.until && new Date() > new Date(t.until + 'T23:59:59+09:00');
      var cut = expired ? 0 : Math.min(t.cut, tax);
      var pay = tax - cut;
      var list = [
        [kind === 'new' ? '과세표준 (부가세 뺀 가격)' : '과세표준 (실제 거래 금액)', won(base)],
        ['세율', Math.round(t.rate * 1000) / 10 + '% (' + t.name + ')'],
        ['산출 취득세', won(tax)]
      ];
      if (t.cut) list.push(['감면 (' + won(t.cut) + ' 한도, ' + t.until.replace(/-/g, '.') + '까지)', expired ? '기한 지남' : '− ' + won(cut)]);
      var html = '<p class="big">' + won(pay) + '<small>내야 할 취득세</small></p>' + rows(list);
      var notes = [];
      if (kind === 'used') notes.push('중고차는 거래 금액이 시가표준액보다 낮으면 시가표준액으로 계산합니다.');
      if (t.note) notes.push(t.note);
      if (expired) notes.push('감면 기한이 지났습니다. 연장 여부는 위택스나 관할 시·군·구청에서 확인하세요.');
      notes.push('공채 매입, 번호판·등록 수수료, 탁송료는 별도입니다.');
      html += '<p class="note">' + notes.join(' ') + '</p>';
      $('at-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 11. 자동차세 ─────────────────────────────────────── */
  (function () {
    var f = $('calc-cartax');
    if (!f) return;
    // 지방세법 제127조·제128조, 시행령 제122조·제125조 (2026.11 시행 기준)
    function run() {
      var ev = $('ct-fuel').value === 'ev', cc = Math.round(num('ct-cc'));
      var y0 = Math.round(num('ct-year')), half = $('ct-half').value, Y = Math.round(num('ct-tax'));
      if (!ev && !cc) { $('ct-out').innerHTML = '<p class="note">배기량을 넣으면 계산됩니다.</p>'; return; }
      if (!y0 || !Y || Y < y0) { $('ct-out').innerHTML = '<p class="note">세금을 낼 연도는 최초 등록 연도와 같거나 그 이후여야 합니다.</p>'; return; }
      var A, h1, h2, age1, age2;
      if (ev) {
        A = 100000; h1 = h2 = A / 2;
      } else {
        A = cc * (cc <= 1000 ? 80 : cc <= 1600 ? 140 : 200);
        age2 = Y - y0 + 1;
        age1 = half === '2' ? Y - y0 : age2;
        var part = function (n) { n = Math.min(Math.max(n, 2), 12); return A / 2 - A / 2 * 0.05 * (n - 2); };
        h1 = part(age1); h2 = part(age2);
      }
      var year = h1 + h2;
      var edu = year * 0.3;
      var leap = (Y % 4 === 0 && Y % 100 !== 0) || Y % 400 === 0;
      var days = leap ? 335 : 334, total = leap ? 366 : 365;
      var disc = year * days / total * 0.05;                 // 1월 연납: 2.1~12.31분 × 연 5%
      var janTax = year - disc, janAll = janTax * 1.3;
      var list = [
        ['자동차세 (1년)', won(year) + (ev ? ' (전기차 정액)' : '')],
        ['지방교육세 (30%)', won(edu)],
        ['6월 고지 (상반기)', won(h1 * 1.3)],
        ['12월 고지 (하반기)', won(h2 * 1.3)],
        ['1월 연납 시 (약 ' + (days / total * 5).toFixed(1) + '% 할인)', won(janAll)]
      ];
      var html = '<p class="big">' + won(year + edu) + '<small>' + Y + '년 1년 자동차세 (교육세 포함)</small></p>' + rows(list);
      var notes = [];
      if (!ev) notes.push('차령 ' + (age1 === age2 ? age2 + '년' : '상반기 ' + age1 + '년 · 하반기 ' + age2 + '년') + ', 경감률 ' + (age1 === age2 ? Math.round((1 - h2 / (A / 2)) * 100) + '%' : Math.round((1 - h1 / (A / 2)) * 100) + '% · ' + Math.round((1 - h2 / (A / 2)) * 100) + '%') + '.');
      if (Y === y0) notes.push('처음 등록한 해에는 등록일부터 날수만큼만 냅니다(위 금액보다 적음).');
      if (!ev && year <= 100000) notes.push('1년 자동차세가 10만원 이하라 6월에 1년치가 한 번에 고지될 수 있습니다.');
      notes.push('표준세율 기준이며 지자체 조례·원 단위 절사로 고지서와 조금 다를 수 있습니다.');
      html += '<p class="note">' + notes.join(' ') + '</p>';
      $('ct-out').innerHTML = html;
    }
    bind(f, run);
  })();
  /* ── 12. 월 보험료 적정선 ─────────────────────────────── */
  (function () {
    var f = $('calc-insbudget');
    if (!f) return;
    function run() {
      var salary = num('ib-salary'), now = num('ib-now');
      if (!salary) { $('ib-out').innerHTML = '<p class="note">연봉을 넣으면 계산됩니다.</p>'; return; }
      var d = deductions(salary / 12, 200000, 1, 0);
      var net = salary / 12 - d.total;
      var lo = Math.floor(net * 0.05 / 1000) * 1000, hi = Math.floor(net * 0.10 / 1000) * 1000;
      var list = [
        ['월 예상 실수령액', won(net)],
        ['적정선 하단 (실수령의 5%)', won(lo)],
        ['적정선 상단 (실수령의 10%)', won(hi)]
      ];
      var msg = '';
      if (now) {
        var pct = now / net * 100;
        list.push(['지금 내는 보험료', won(now) + ' (실수령의 ' + pct.toFixed(1) + '%)']);
        msg = pct > 10 ? '실수령의 10%를 넘습니다. 저축성·중복 보장이 섞여 있지 않은지 점검해 보세요.'
            : pct >= 5 ? '적정 범위 안입니다. 보장 내용이 겹치지 않는지만 확인하세요.'
            : '적정선보다 낮습니다. 실손 등 기본 보장이 빠지지 않았는지 확인하세요.';
      }
      $('ib-out').innerHTML = '<p class="big">' + won(lo) + ' ~ ' + won(hi) + '<small>월 보험료 적정선</small></p>' + rows(list) +
        '<p class="note">' + (msg ? msg + ' ' : '') + '부양가족이 없는 사회초년생은 낮은 쪽부터 시작해도 충분한 경우가 많습니다. 흔히 쓰이는 어림 기준이며 정답은 아닙니다.</p>';
    }
    bind(f, run);
  })();
  /* ── 13. 리볼빙 수수료 ─────────────────────────────────── */
  (function () {
    var f = $('calc-revolving');
    if (!f) return;
    function run() {
      var bill = num('rv-bill'), pay = num('rv-pay'), rate = num('rv-rate') / 100, ratio = num('rv-ratio') / 100;
      if (!bill) { $('rv-out').innerHTML = '<p class="note">카드값을 넣으면 계산됩니다.</p>'; return; }
      var carry = Math.max(bill - pay, 0);
      if (!carry) { $('rv-out').innerHTML = '<p class="big">0원<small>넘어가는 금액 없음</small></p><p class="note">카드값을 모두 내면 리볼빙 수수료가 없습니다.</p>'; return; }
      if (ratio <= 0) ratio = 0.1;
      var bal = carry, totalFee = 0, months = 0, first = carry * rate / 12;
      while (bal > 0 && months < 600) {           // 매달: 잔액 × 결제비율 + 그달 수수료 납부
        var fee = bal * rate / 12;
        totalFee += fee;
        bal -= Math.min(bal, Math.max(bal * ratio, 50000));   // 최소 결제 원금 5만원 가정
        months++;
      }
      var y = Math.floor(months / 12), m = months % 12;
      $('rv-out').innerHTML = '<p class="big">' + won(totalFee) + '<small>다 갚을 때까지 예상 수수료</small></p>' + rows([
        ['다음 달로 넘어가는 금액', won(carry)],
        ['다음 달 수수료 (한 달분)', won(first)],
        ['다 갚기까지 걸리는 기간', (y ? y + '년 ' : '') + m + '개월'],
        ['갚는 돈 합계 (원금 + 수수료)', won(carry + totalFee)]
      ]) + '<p class="note">매달 남은 잔액의 ' + Math.round(ratio * 100) + '%(최소 5만원)와 그달 수수료를 내고, 새로 쓰는 돈은 없다고 가정한 추정입니다. 그사이 카드를 더 쓰면 기간과 수수료가 늘어납니다.</p>';
    }
    bind(f, run);
  })();
  /* ── 14. 월 예산 짜기 ─────────────────────────────────── */
  (function () {
    var f = $('calc-budget');
    if (!f) return;
    function run() {
      var net = num('bg-net');
      if (!net) { $('bg-out').innerHTML = '<p class="note">실수령액을 넣으면 바로 계산됩니다.</p>'; return; }
      var rate = Math.min(Math.max(num('bg-rate'), 0), 100) / 100;
      var fixed = num('bg-rent') + num('bg-phone') + num('bg-bus') + num('bg-ins') + num('bg-loan') + num('bg-etc');
      var save = floor10(net * rate);
      var live = net - save - fixed;
      var fixPct = fixed / net * 100;
      var html;
      if (live <= 0) {
        html = '<p class="big">' + won(live) + '<small>생활비가 모자랍니다</small></p>' +
          '<p class="warn">저축과 고정비만으로 실수령액을 넘습니다. 저축 비율을 낮추거나 고정비를 줄여 생활비가 남게 조정해 보세요.</p>';
      } else {
        html = '<p class="big">' + won(live / 4.345) + '<small>일주일 생활비</small></p>' +
          '<p class="note">하루 약 ' + won(live / 30.4) + ' · 한 달 생활비 ' + won(live) + '</p>';
      }
      var need = 6;
      var emerg = (fixed + Math.max(live, 0)) * 3;
      var emergLine = save > 0 ? Math.ceil(emerg / save) + '개월 (매달 저축액 기준)' : '저축액이 없으면 모을 수 없음';
      html += rows([
        ['실수령액', won(net)],
        ['① 저축 (먼저 떼기, ' + Math.round(rate * 100) + '%)', won(save)],
        ['② 고정비 합계 (실수령의 ' + fixPct.toFixed(1) + '%)', won(fixed)],
        ['③ 생활비 (나머지)', won(live)],
        ['비상금 목표 (월 지출 3개월분)', won(emerg)],
        ['비상금 모으는 데 걸리는 기간', emergLine],
        ['1년 저축 합계', won(save * 12)]
      ]);
      var n = Math.round(net * 0.5), w = Math.round(net * 0.3), s20 = Math.round(net * 0.2);
      html += '<p class="note" style="margin-top:14px"><b>50/30/20 기준과 비교</b></p>' + rows([
        ['필요 지출 50%', won(n) + (fixed > n ? ' <span class="warn">고정비가 넘음</span>' : '')],
        ['하고 싶은 지출 30%', won(w)],
        ['저축 20%', won(s20) + (save < s20 ? ' (내 저축 ' + won(save) + ')' : ' ✓')]
      ]);
      if (fixPct > 50) html += '<p class="warn">고정비가 실수령액의 절반을 넘습니다. 월세·통신비·보험료·구독료부터 점검해 보세요.</p>';
      html += '<p class="note">한 달은 평균 4.345주, 30.4일로 나눴습니다. 비상금은 고정비와 생활비를 합친 한 달 지출의 3개월분으로 잡았고, 여유가 되면 ' + need + '개월분까지 늘려 두면 좋습니다.</p>';
      $('bg-out').innerHTML = html;
    }
    bind(f, run);
  })();
  /* ── 15. 모두의카드(K-패스) 교통비 환급 ───────────────────── */
  (function () {
    var f = $('calc-modu');
    if (!f) return;
    // 수도권 기준 (2026년 10월 이용분부터): [정률, 일반형 기준금액, 플러스형 기준금액]
    var TYPES = {
      normal: [0.20, 62000, 100000, '일반'],
      youth:  [0.30, 55000, 90000, '청년·2자녀·어르신'],
      multi:  [0.50, 45000, 80000, '3자녀 이상'],
      low:    [0.533, 45000, 80000, '저소득층']
    };
    function run() {
      var t = TYPES[$('md-type').value] || TYPES.normal;
      var basic = num('md-basic'), plus = num('md-plus'), shift = Math.min(num('md-shift'), basic + plus);
      var trips = num('md-trips'), total = basic + plus;
      if (!total) { $('md-out').innerHTML = '<p class="note">한 달 교통비를 넣으면 계산됩니다.</p>'; return; }
      var rate = (total - shift) * t[0] + shift * (t[0] + 0.3);
      var gen = Math.max(basic - t[1], 0);
      var plu = Math.max(total - t[2], 0);
      var list = [['정률형 (' + Math.round(t[0] * 1000) / 10 + '% 환급)', rate], ['정액형 일반형 (기준 ' + won(t[1]) + ')', gen], ['정액형 플러스형 (기준 ' + won(t[2]) + ')', plu]];
      var best = list.reduce(function (a, b) { return b[1] > a[1] ? b : a; });
      var html;
      if (trips && trips < 15) {
        html = '<p class="big">0원<small>월 15회 미만이라 환급 없음</small></p><p class="warn">한 달에 15번 이상 타야 환급됩니다(가입한 첫 달은 예외).</p>';
      } else {
        html = '<p class="big">' + won(best[1]) + '<small>예상 환급액 · ' + best[0].split(' (')[0] + ' 적용</small></p>';
      }
      html += rows(list.map(function (r) { return [r[0] + (r === best ? ' ✔' : ''), won(r[1])]; }).concat([
        ['한 달 교통비', won(total)],
        ['환급 뒤 실제 부담', won(total - (trips && trips < 15 ? 0 : best[1]))]
      ]));
      html += '<p class="note">' + t[3] + ' 유형, 수도권 기준 추정입니다. 세 방식 중 가장 많이 돌려받는 방식이 자동으로 적용됩니다. 실제 환급은 이용 건별로 계산되어 조금 다를 수 있습니다.</p>';
      $('md-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 16. 전세 vs 월세 비교 ─────────────────────────────────── */
  (function () {
    var f = $('calc-rent');
    if (!f) return;
    var TAX = 0.154;   // 이자소득 원천징수 14% + 지방소득세 1.4%
    function run() {
      var jd = num('rt-jeonse'), loan = Math.min(num('rt-loan'), jd), lr = num('rt-loanrate') / 100;
      var wd = num('rt-wdeposit'), rent = num('rt-rent'), dr = num('rt-saverate') / 100, base = num('rt-base') / 100;
      if (!jd || !rent) { $('rt-out').innerHTML = '<p class="note">전세 보증금과 월세를 넣으면 계산됩니다.</p>'; return; }
      var own = jd - loan, after = dr * (1 - TAX);
      var jLoan = loan * lr / 12, jOpp = own * after / 12, jTotal = jLoan + jOpp;
      var wOpp = wd * after / 12, wTotal = rent + wOpp;
      var diff = wTotal - jTotal;
      var html = '<p class="big">' + (diff >= 0 ? '전세' : '월세') + '가 한 달 ' + won(Math.abs(diff)) + ' 덜 듦<small>1년이면 ' + won(Math.abs(diff) * 12) + ' 차이</small></p>';
      html += rows([
        ['전세 한 달 비용', won(jTotal)],
        ['└ 대출 이자', won(jLoan)],
        ['└ 내 돈을 묶어 둔 비용 (세후 이자)', won(jOpp)],
        ['월세 한 달 비용', won(wTotal)],
        ['└ 월세', won(rent)],
        ['└ 월세 보증금을 묶어 둔 비용', won(wOpp)]
      ]);
      if (jd > wd) {
        var conv = rent * 12 / (jd - wd);
        var cap = Math.min(0.10, base + 0.02);
        html += rows([
          ['이 집의 전월세 전환율', (conv * 100).toFixed(1) + '%'],
          ['법정 상한 (기준금리 + 2%, 최대 10%)', (cap * 100).toFixed(1) + '%']
        ]);
        html += '<p class="note">전환율이 내 대출 금리보다 높으면 대출을 받아 전세로 가는 쪽이, 낮으면 월세가 유리한 편입니다. 법정 상한은 계약 기간 중 보증금 일부를 월세로 바꿀 때 적용됩니다.</p>';
      }
      html += '<p class="note">관리비, 중개보수, 전세보증보험료, 월세 세액공제는 넣지 않은 단순 비교입니다. 보증금을 돌려받지 못할 위험은 계산에 들어 있지 않습니다.</p>';
      $('rt-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 17. 적금·예금 만기 이자 ───────────────────────────────── */
  (function () {
    var f = $('calc-saving');
    if (!f) return;
    function run() {
      var kind = $('sv-kind').value, amt = num('sv-amount'), n = Math.round(num('sv-months')), r = num('sv-rate') / 100;
      var comp = $('sv-comp').value === 'comp', taxed = $('sv-tax').value === 'tax';
      if (!amt || !n || !r) { $('sv-out').innerHTML = '<p class="note">금액, 기간, 금리를 넣으면 계산됩니다.</p>'; return; }
      var i = r / 12, principal, interest;
      if (kind === 'deposit') {
        principal = amt;
        interest = comp ? amt * (Math.pow(1 + i, n) - 1) : amt * i * n;
      } else {
        principal = amt * n;
        interest = comp ? amt * ((1 + i) * (Math.pow(1 + i, n) - 1) / i - n) : amt * i * n * (n + 1) / 2;
      }
      interest = Math.floor(interest);
      var it = taxed ? floor10(interest * 0.14) : 0, lt = taxed ? floor10(it * 0.1) : 0;
      var net = interest - it - lt;
      var html = '<p class="big">' + won(principal + net) + '<small>만기에 받는 돈 (세후)</small></p>';
      html += rows([
        ['원금 합계', won(principal)],
        ['세전 이자', won(interest)],
        ['이자소득세 (14%)', '-' + won(it)],
        ['지방소득세 (1.4%)', '-' + won(lt)],
        ['세후 이자', won(net)]
      ]);
      if (kind === 'saving') {
        var eq = interest / principal / (n / 12);
        html += '<p class="note">적금은 매달 넣은 돈마다 만기까지 남은 기간만큼만 이자가 붙습니다. 그래서 원금 합계 기준으로 보면 세전 연 ' + (Math.round(eq * 1000) / 10) + '%를 받은 셈이고, 같은 돈을 처음부터 같은 금리 예금에 넣은 것보다 이자가 적습니다.</p>';
      }
      html += '<p class="note">매달 같은 날 넣고 만기까지 유지했을 때의 추정입니다. 우대금리 조건, 중도해지, 은행별 원 단위 처리에 따라 실제 금액은 조금 다를 수 있습니다.</p>';
      $('sv-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 18. 출산전후휴가·육아휴직 급여 ─────────────────────────── */
  (function () {
    var f = $('calc-parental');
    if (!f) return;
    var MAT_CAP30 = 2200000;   // 출산전후휴가 급여 30일 상한 (90일 660만원, 고시 제2026-67호, 2026.9.18~12.31)
    var SIX = [2500000, 2500000, 3000000, 3500000, 4000000, 4500000];   // 6+6 부모육아휴직제 월 상한
    function run() {
      var w = num('pl-wage'), small = $('pl-size').value === 'small', mat = $('pl-mat').value === 'yes';
      var n = Math.min(Math.round(num('pl-months')), 18), both = $('pl-both').value === 'yes';
      if (!w) { $('pl-out').innerHTML = '<p class="note">월 통상임금을 넣으면 계산됩니다.</p>'; return; }
      var html = '', total = 0;
      if (mat) {
        var ins = small ? Math.min(w, MAT_CAP30) * 3 : Math.min(w, MAT_CAP30);
        var co = small ? Math.max(w - MAT_CAP30, 0) * 2 : w * 2;
        total += ins + co;
        html += '<h3>출산전후휴가 90일</h3>' + rows([
          ['고용보험에서 받는 급여', won(ins)],
          ['회사가 주는 돈', won(co)],
          ['합계', won(ins + co)]
        ]);
      }
      if (n > 0) {
        var list = [], sum = 0;
        for (var m = 1; m <= n; m++) {
          var a;
          if (m <= 6 && both && m <= Math.min(n, 6)) a = Math.min(w, SIX[m - 1]);
          else if (m <= 3) a = Math.min(w, 2500000);
          else if (m <= 6) a = Math.min(w, 2000000);
          else a = Math.min(w * 0.8, 1600000);
          a = Math.max(a, 700000);
          sum += a;
          list.push(a);
        }
        total += sum;
        var lines = [];
        var i = 0;
        while (i < list.length) {
          var j = i;
          while (j + 1 < list.length && list[j + 1] === list[i]) j++;
          lines.push([(i === j ? (i + 1) + '개월째' : (i + 1) + '~' + (j + 1) + '개월째'), '월 ' + won(list[i])]);
          i = j + 1;
        }
        lines.push(['육아휴직 ' + n + '개월 합계', won(sum)]);
        html += '<h3>육아휴직 ' + n + '개월' + (both ? ' (6+6 적용)' : '') + '</h3>' + rows(lines);
      }
      html = '<p class="big">' + won(total) + '<small>휴가·휴직 기간에 받는 돈 합계 (세전 추정)</small></p>' + html;
      html += '<p class="note">통상임금은 휴가·휴직 시작일 기준입니다. 고용보험 가입 기간 180일 이상 등 받을 조건을 채웠다고 보고 계산했고, 최저임금 하한과 일할 계산은 단순화했습니다.</p>';
      $('pl-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* ── 19. 자취 첫 달 생활비 ─────────────────────────────────── */
  (function () {
    var f = $('calc-living');
    if (!f) return;
    var FIX = ['lv-rent', 'lv-mgmt', 'lv-util', 'lv-phone', 'lv-trans', 'lv-sub'];
    var VAR = ['lv-food', 'lv-goods', 'lv-etc'];
    var ONCE = ['lv-move', 'lv-broker', 'lv-furn', 'lv-start'];
    function sum(ids) { return ids.reduce(function (a, id) { return a + num(id); }, 0); }
    function run() {
      var pay = num('lv-pay'), dep = num('lv-deposit');
      var fix = sum(FIX), vari = sum(VAR), once = sum(ONCE), monthly = fix + vari;
      if (!pay) { $('lv-out').innerHTML = '<p class="note">월 실수령액을 넣으면 계산됩니다.</p>'; return; }
      var left = pay - monthly, house = num('lv-rent') + num('lv-mgmt');
      var html = '<p class="big">' + (left >= 0 ? '매달 ' + won(left) + ' 남음' : '매달 ' + won(-left) + ' 부족') + '<small>실수령액에서 생활비를 뺀 금액</small></p>';
      html += rows([
        ['고정비 (월세·관리비·공과금·통신·교통·구독)', won(fix)],
        ['변동비 (식비·생활용품·기타)', won(vari)],
        ['한 달 생활비 합계', won(monthly)],
        ['주거비 비중 (월세+관리비 ÷ 실수령액)', Math.round(house / pay * 100) + '%'],
        ['첫 달 한 번 드는 돈 (이사·중개보수·가구·초기 생필품)', won(once)],
        ['보증금', won(dep)],
        ['입주 전에 준비할 돈 (보증금 + 한 번 드는 돈 + 첫 달 월세)', won(dep + once + num('lv-rent'))]
      ]);
      if (house / pay > 0.3) html += '<p class="warn">월세와 관리비가 실수령액의 30%를 넘습니다. 저축할 여유가 줄어드니 집 조건이나 다른 지출을 다시 살펴보세요.</p>';
      if (left > 0) html += '<p class="note">남는 돈 중 일부는 첫 달부터 비상금이나 적금으로 먼저 떼어 두세요. 처음 몇 달은 예상하지 못한 생활용품 구입이 이어지는 경우가 많습니다.</p>';
      $('lv-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* 21. 깡통전세 위험 비율 */
  (function () {
    var f = $('calc-registry');
    if (!f) return;
    function run() {
      var price = num('rg-price'), loan = num('rg-loan'), prior = num('rg-prior'), mine = num('rg-mine'), rate = num('rg-rate');
      if (!price || !mine) { $('rg-out').innerHTML = '<p class="note">집 시세와 내 보증금을 넣으면 계산됩니다.</p>'; return; }
      if (!rate || rate > 100) rate = 80;
      var ahead = loan + prior, ratio = (ahead + mine) / price * 100;
      var sale = price * rate / 100, back = Math.max(0, Math.min(mine, sale - ahead)), lost = mine - back;
      var lv = ratio < 60 ? '비교적 여유' : ratio <= 80 ? '주의' : '위험';
      var html = '<p class="big">' + ratio.toFixed(0) + '% · ' + lv + '<small>(앞선 빚 + 내 보증금) ÷ 시세</small></p>';
      html += rows([
        ['앞선 빚 (채권최고액 + 앞선 보증금)', won(ahead)],
        ['앞선 빚 + 내 보증금', won(ahead + mine)],
        ['시세의 ' + rate + '%에 낙찰되면 받는 돈 (대략)', won(sale)],
        ['그중 내 보증금으로 돌아올 돈 (대략)', won(back)],
        ['못 돌려받을 수 있는 돈 (대략)', won(lost)]
      ]);
      if (ratio > 80) html += '<p class="warn">앞선 빚과 보증금이 시세에 너무 가깝습니다. 집값이 조금만 떨어져도 보증금을 다 돌려받지 못할 수 있으니 보증금을 낮추거나 다른 집을 찾아보세요.</p>';
      else if (ratio >= 60) html += '<p class="warn">전세보증금 반환보증 가입이 되는 집인지 계약 전에 꼭 확인하세요.</p>';
      if (lost > 0 && ratio <= 80) html += '<p class="note">낙찰가율을 낮게 잡으면 못 돌려받는 돈이 생길 수 있습니다. 보증보험으로 대비하세요.</p>';
      $('rg-out').innerHTML = html;
    }
    bind(f, run);
  })();

  /* 20. 2027 연차 플래너 */
  (function () {
    var f = $('calc-leaveplan');
    if (!f) return;
    var HOL = {
      '2027-01-01': '1월 1일', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일(설)',
      '2027-03-01': '3·1절', '2027-05-01': '노동절', '2027-05-03': '대체공휴일(노동절)', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날',
      '2027-06-06': '현충일', '2027-07-17': '제헌절', '2027-07-19': '대체공휴일(제헌절)', '2027-08-15': '광복절', '2027-08-16': '대체공휴일(광복절)',
      '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴', '2027-10-03': '개천절', '2027-10-04': '대체공휴일(개천절)',
      '2027-10-09': '한글날', '2027-10-11': '대체공휴일(한글날)', '2027-12-25': '기독탄신일', '2027-12-27': '대체공휴일(성탄절)', '2028-01-01': '1월 1일'
    };
    var KEY = 'fj-leaveplan-2027', DAY = 864e5, WD = '일월화수목금토';
    var T0 = Date.UTC(2026, 11, 26), N = 380; // 2026-12-26 ~ 2028-01-09
    var Y0 = Math.round((Date.UTC(2027, 0, 1) - T0) / DAY), Y1 = Math.round((Date.UTC(2027, 11, 31) - T0) / DAY);
    function dt(i) { return new Date(T0 + i * DAY); }
    function key(i) { return dt(i).toISOString().slice(0, 10); }
    function md(i) { var d = dt(i); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일'; }
    function mdw(i) { return md(i) + '(' + WD[dt(i).getUTCDay()] + ')'; }
    var off = [], hol = [];
    for (var i = 0; i < N; i++) { var w = dt(i).getUTCDay(); hol[i] = HOL[key(i)] || ''; off[i] = w === 0 || w === 6 || !!hol[i]; }
    // 쉬는 날 묶음(run)
    var runs = [];
    for (i = 0; i < N; i++) if (off[i] && (i === 0 || !off[i - 1])) { var j = i; while (j + 1 < N && off[j + 1]) j++; var h = false; for (var x = i; x <= j; x++) if (hol[x]) h = true; runs.push({ s: i, e: j, h: h }); }
    function cands(maxK) {
      var c = [];
      for (var a = 0; a < runs.length; a++) for (var b = a + 1; b < runs.length; b++) {
        var k = 0, h = false;
        for (var r = a; r <= b; r++) { if (runs[r].h) h = true; if (r > a) k += runs[r].s - runs[r - 1].e - 1; }
        if (k > maxK) break;
        if (!h || runs[b].e < Y0 || runs[a].s > Y1 || runs[a].s < Y0 - 2) continue;
        var days = []; for (r = a + 1; r <= b; r++) for (x = runs[r - 1].e + 1; x < runs[r].s; x++) days.push(x);
        if (days[0] < Y0 || days[days.length - 1] > Y1) continue;
        c.push({ s: runs[a].s, e: runs[b].e, k: k, L: runs[b].e - runs[a].s + 1, days: days });
      }
      return c;
    }
    function plan(B, maxK) {
      var c = cands(maxK).sort(function (p, q) { return p.e - q.e; }), n = c.length;
      var dp = [], ch = [];
      for (var t = 0; t <= n; t++) { dp.push([]); ch.push([]); for (var b = 0; b <= B; b++) { dp[t][b] = 0; ch[t][b] = false; } }
      for (t = 1; t <= n; t++) {
        for (b = 0; b <= B; b++) dp[t][b] = dp[t - 1][b];
        var w = c[t - 1], p = 0;
        for (var q = t - 1; q >= 1; q--) if (c[q - 1].e < w.s - 1) { p = q; break; }
        for (b = w.k; b <= B; b++) {
          var v = dp[p][b - w.k] + w.L * 100 - w.k;
          if (v > dp[t][b]) { dp[t][b] = v; ch[t][b] = p + 1; }
        }
      }
      var res = [], bb = B;
      for (t = n; t >= 1;) { if (ch[t][bb]) { var w2 = c[t - 1]; res.push(w2); bb -= w2.k; t = ch[t][bb + w2.k] - 1; } else t--; }
      return res.reverse();
    }
    var leave = {};
    function load() { try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && v.days) { leave = {}; v.days.forEach(function (d) { leave[d] = 1; }); return true; } } catch (e) {} return false; }
    function save() { try { localStorage.setItem(KEY, JSON.stringify({ days: Object.keys(leave) })); } catch (e) {} }
    function auto() {
      var B = Math.max(0, Math.min(25, Math.floor(num('lp-budget')))), mk = +$('lp-max').value || 4;
      leave = {}; plan(B, mk).forEach(function (w) { w.days.forEach(function (d) { leave[key(d)] = 1; }); }); save(); draw();
    }
    function isRest(i) { return off[i] || !!leave[key(i)]; }
    function draw() {
      var B = Math.floor(num('lp-budget')), used = 0, list = [];
      for (var i = Y0; i <= Y1; i++) if (leave[key(i)]) { used++; list.push(i); }
      var streaks = [];
      for (i = Y0 - 2; i < N; i++) if (isRest(i) && !isRest(i - 1)) { var j = i; while (j + 1 < N && isRest(j + 1)) j++; if (j - i + 1 >= 3 && j >= Y0 && i <= Y1) { var k = 0; for (var x = i; x <= j; x++) if (leave[key(x)]) k++; streaks.push({ s: i, e: j, k: k }); } i = j; }
      var big = streaks.filter(function (s) { return s.k > 0; }), longest = streaks.reduce(function (m, s) { return Math.max(m, s.e - s.s + 1); }, 0);
      var total = big.reduce(function (a, s) { return a + s.e - s.s + 1; }, 0);
      var html = '<p class="big">연차 ' + used + '일로 연휴 ' + big.length + '번<small>연차 낀 연휴 합계 ' + total + '일 쉼, 가장 긴 연휴 ' + longest + '일</small></p>';
      if (B && used > B) html += '<p class="warn">넣은 연차 일수(' + B + '일)보다 ' + (used - B) + '일 더 썼습니다.</p>';
      else if (B) html += '<p class="note">남은 연차 ' + (B - used) + '일</p>';
      if (streaks.length) {
        html += '<table class="rows"><tbody>' + streaks.map(function (s) {
          var end = dt(s.e).getUTCFullYear() > 2027 ? '2028년 ' + md(s.e) : md(s.e);
          return '<tr><td>' + md(s.s) + ' ~ ' + end + (s.k ? ' <em class="lp-k">연차 ' + s.k + '일</em>' : '') + '</td><td>' + (s.e - s.s + 1) + '일</td></tr>';
        }).join('') + '</tbody></table>';
      }
      if (list.length) html += '<p class="lp-list"><b>연차 쓰는 날</b> ' + list.map(mdw).join(', ') + ' <button type="button" id="lp-copy">목록 복사</button></p>';
      $('lp-out').innerHTML = html;
      var cp = $('lp-copy');
      if (cp) cp.onclick = function () {
        var t = '2027 연차 계획: ' + list.map(mdw).join(', ');
        try { navigator.clipboard.writeText(t).then(function () { cp.textContent = '복사됨'; }, function () { cp.textContent = '복사 실패'; }); } catch (e) { cp.textContent = '복사 실패'; }
      };
      var inRun = {};
      streaks.forEach(function (s) { for (var x = s.s; x <= s.e; x++) inRun[x] = 1; });
      var cal = '';
      for (var m = 0; m < 12; m++) {
        var first = Math.round((Date.UTC(2027, m, 1) - T0) / DAY), dim = new Date(Date.UTC(2027, m + 1, 0)).getUTCDate();
        cal += '<div class="lp-m"><h4>' + (m + 1) + '월</h4><div class="lp-g">' + '일월화수목금토'.split('').map(function (c) { return '<span class="lp-h">' + c + '</span>'; }).join('');
        for (var p = 0; p < dt(first).getUTCDay(); p++) cal += '<span></span>';
        for (var d = 0; d < dim; d++) {
          var ix = first + d, kk = key(ix), cls = [], w = dt(ix).getUTCDay();
          if (hol[ix]) cls.push('hol'); else if (w === 0 || w === 6) cls.push('we');
          if (leave[kk]) cls.push('lv');
          if (inRun[ix]) cls.push('run');
          var can = !off[ix];
          cal += can ? '<button type="button" class="' + cls.join(' ') + '" data-d="' + kk + '" aria-pressed="' + (leave[kk] ? 'true' : 'false') + '" title="' + mdw(ix) + (leave[kk] ? ' 연차' : ' 눌러서 연차 넣기') + '">' + (d + 1) + '</button>'
                      : '<span class="' + cls.join(' ') + '" title="' + mdw(ix) + (hol[ix] ? ' ' + hol[ix] : '') + '">' + (d + 1) + '</span>';
        }
        cal += '</div></div>';
      }
      $('lp-cal').innerHTML = cal;
    }
    $('lp-cal').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-d]'); if (!b) return;
      var k = b.getAttribute('data-d'); if (leave[k]) delete leave[k]; else leave[k] = 1; save(); draw();
    });
    $('lp-auto').onclick = auto;
    $('lp-clear').onclick = function () { leave = {}; save(); draw(); };
    $('lp-budget').addEventListener('change', auto);
    $('lp-max').addEventListener('change', auto);
    if (load()) draw(); else auto();
  })();
})();
