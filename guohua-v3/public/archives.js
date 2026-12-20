const archiveTypes = {personal:'个人档案',work:'作品档案',master:'代表作档案'};
const archiveStates = {pending:'待审核',published:'已发表',returned:'已退回'};
async function loadArchives(nextKind) {
  const root = document.querySelector('#archive-content');
  const create = document.querySelector('#archive-create');
  root.textContent = '正在加载…';
  create.disabled = true;
  try {
    const {fields,items} = (await api('/api/archives')).data;
    create.disabled = false;
    const ownProfile = items.find(row => row.owner === current.id && row.kind === 'personal');
    function choose() {
      root.innerHTML = `<section class="growth-card form"><h3>个人档案</h3>
        <label>我的身份<select id="archive-role"><option value="">请选择</option><option value="scholar">学者</option><option value="expert">专家</option></select></label>
        <div id="archive-next"></div></section>`;
      const role = root.querySelector('#archive-role');
      const next = root.querySelector('#archive-next');
      role.onchange = () => {
        next.replaceChildren();
        if (role.value === 'scholar') {
          next.textContent = '学者版档案尚未开放。';
          return;
        }
        if (role.value !== 'expert') return;
        edit('personal', ownProfile);
      };
    }
    function edit(kind,record) {
      root.innerHTML = '<form class="growth-card form"><h3></h3></form>';
      const form = root.firstElementChild;
      form.dataset.archiveKind = kind;
      form.querySelector('h3').textContent = '专家 · '+archiveTypes[kind];
      const heading = form.querySelector('h3');
      const header = document.createElement('header');
      heading.replaceWith(header);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'secondary inline';
      toggle.textContent = '收起选填列表';
      toggle.setAttribute('aria-expanded', 'true');
      toggle.onclick = () => {
        const collapsed = form.classList.toggle('hide-optional');
        toggle.textContent = collapsed ? '展开选填列表' : '收起选填列表';
        toggle.setAttribute('aria-expanded', String(!collapsed));
      };
      header.append(heading, toggle);
      for (const [i,field] of fields[kind].entries()) {
        const label = document.createElement('label');
        if (!field.required) label.classList.add('archive-optional');
        label.textContent = field.label + (field.required ? ' *' : '');
        const input = document.createElement(field.options?'select':field.hint?.length>22?'textarea':'input');
        if (field.options) for (const v of ['',...field.options]) input.add(new Option(v || ('请选择' + field.label), v));
        if (field.suggestions) {
          const list = document.createElement('datalist');
          list.id = 'archive-options-'+i;
          for (const value of field.suggestions) list.append(new Option(value,value));
          input.setAttribute('list',list.id);
          label.append(list);
        }
        input.name = field.label;
        input.required = field.required;
        input.maxLength = 5000;
        if (!field.options) input.placeholder = field.hint || '';
        input.value = record?.values[field.label] || '';
        label.append(input);
        form.append(label);
      }
      let image = record?.image || '';
      const file = document.createElement('input');
      if (kind !== 'personal') {
        const label = document.createElement('label');
        label.textContent = image?'更换作品原图':'作品原图';
        file.type='file'; file.accept='image/jpeg,image/png,image/gif,image/webp';
        file.required = kind==='work' && !image;
        if (kind === 'master') label.classList.add('archive-optional');
        file.onchange=()=>{if(kind==='work' && file.files[0]) form.elements['高清原图文件名'].value=file.files[0].name;};
        label.append(file);form.append(label);
      }
      const actions = document.createElement('div');
      actions.className = 'growth-actions';
      const destinations = kind === 'personal'
        ? [['work', '作品档案'], ['master', '代表作档案']]
        : [['', '提交审核']];
      for (const [destination, label] of destinations) {
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'primary compact';
        submit.dataset.destination = destination;
        submit.textContent = label;
        actions.append(submit);
      }
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'secondary inline';
      back.textContent = record || kind === 'personal' ? '返回档案列表' : '返回个人档案';
      back.onclick = () => loadArchives(!record && kind !== 'personal' ? 'personal' : undefined);
      form.append(actions, back);
      form.onsubmit = async event => {
        event.preventDefault();
        const destination = event.submitter?.dataset.destination || destinations[0][0];
        const buttons = actions.querySelectorAll('button');
        buttons.forEach(button => { button.disabled = true; });
        back.disabled = true;
        create.disabled = true;
        try {
          const values = Object.fromEntries(new FormData(form));
          const profileUnchanged = kind === 'personal' && record && record.status !== 'returned'
            && Object.entries(values).every(([key, value]) => value.trim() === (record.values[key] || ''));
          if (!profileUnchanged) {
            if (file.files?.[0]) image = await uploadFile(file.files[0], 'image');
            await api('/api/archives', {
              method: 'POST',
              body: JSON.stringify({kind, id:record?.id, revision:record?.revision, values, image})
            });
            showNotice(kind === 'personal' ? '个人档案已保存并提交审核' : '已提交审核');
          }
          if (destination) {
            edit(destination);
            create.disabled = false;
            root.scrollIntoView({block:'start'});
          } else {
            await loadArchives();
          }
        } catch(error) {
          showNotice(error.message, 'error');
          buttons.forEach(button => { button.disabled = false; });
          back.disabled = false;
          create.disabled = false;
        }
      };
    }
    create.onclick = choose;
    if (nextKind === 'personal') {
      edit('personal', ownProfile);
      return;
    }
    const profiles = new Map(items.filter(row => row.kind === 'personal').map(row => [row.owner, row]));
    const renderValues = values => `<dl>${Object.entries(values).filter(([, value]) => value)
      .map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`;
    const cards = items.map(row => {
      const profile = row.kind === 'personal' ? null : profiles.get(row.owner);
      const title = escapeHtml(row.values['标准姓名'] || row.values['作品名称']);
      const author = escapeHtml(profile?.values['标准姓名'] || row.nickname);
      return `<details class="growth-card archive-card">
        <summary class="archive-card-summary">
          <strong>${title}</strong>
          <span class="archive-card-meta">${author} · ${archiveTypes[row.kind]} · ${archiveStates[row.status]}</span>
          ${row.kind !== 'personal' && row.image ? `<img class="archive-card-image" src="${escapeHtml(row.image)}" alt="${title}" loading="lazy" decoding="async">` : ''}
          <span class="archive-card-toggle"><span>查看档案</span><span>收起档案</span></span>
        </summary>
        <div class="archive-card-body">
        ${profile ? `<details><summary>个人档案 · ${archiveStates[profile.status]}</summary>${renderValues(profile.values)}</details>` : ''}
        ${profile ? `<h4>${archiveTypes[row.kind]}</h4>` : ''}
        ${renderValues(row.values)}
        ${row.owner === current.id ? `<button class="secondary inline" data-edit="${row.id}">编辑</button>` : ''}
        ${current.role === 'admin' && row.status === 'pending' ? `<button data-review="${row.id}" value="published">通过并发表</button><button data-review="${row.id}" value="returned">退回修改</button>` : ''}
        </div>
      </details>`;
    }).join('');
    root.innerHTML = cards ? `<div class="archive-waterfall">${cards}</div>` : '<p class="empty">暂无作品档案。</p>';
    root.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{const row=items.find(x=>x.id===Number(b.dataset.edit));edit(row.kind,row);});
    root.querySelectorAll('[data-review]').forEach(b=>b.onclick=async()=>{
      const row=items.find(x=>x.id===Number(b.dataset.review));
      try { await api('/api/archives',{method:'PATCH',body:JSON.stringify({id:row.id,revision:row.revision,status:b.value})});await loadArchives(); }
      catch(error){showNotice(error.message,'error');}
    });
  } catch (error) {
    root.textContent = error.message === '接口不存在'
      ? '当前后台尚未加载作品档案功能。请重启国画社区 3.0，再重新加载。'
      : error.message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'secondary inline';
    retry.textContent = '重新加载';
    retry.onclick = loadArchives;
    root.append(' ', retry);
  }
}
