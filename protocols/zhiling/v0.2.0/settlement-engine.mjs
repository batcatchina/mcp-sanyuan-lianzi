// Browser demonstration of ZLOP v0.1.0 using the published synthetic fixture.
// No real authorizations, wallet calls, network writes, or payments.
const copy = x => JSON.parse(JSON.stringify(x));
const require = (v,m) => {if(!v)throw Error(m)};
const int = n => Number.isSafeInteger(n)&&n>=0;
const text = v => typeof v==='string'&&v.trim().length>0;
const digest = v => typeof v==='string'&&/^sha256:[0-9a-f]{64}$/.test(v);
export function canonical(x){
  if(x===null || typeof x==='boolean'||int(x))return JSON.stringify(x);
  if(typeof x==='string'){require(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x),'无效 Unicode');return JSON.stringify(x)}
  if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';
  require(x&&typeof x==='object','受限 JSON：禁止负数、浮点、无效值');
  const keys=Object.keys(x).sort();require(keys.every(k=>/^[A-Za-z0-9_.-]+$/.test(k)),'只允许 ASCII 键');
  return '{'+keys.map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
}
export async function hash(x){return 'sha256:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(x))))).map(b=>b.toString(16).padStart(2,'0')).join('');}
export class DemoLedger{
  constructor(){this.orders=new Map();this.seen=new Map();this.receipts=new Set();this.history=[];}
  async apply(e){
    require(e.version==='0.1.0'&&e.mode==='simulation','只允许模拟运行');
    require(text(e.id)&&text(e.order)&&text(e.actor)&&int(e.at)&&e.data,'事件格式错误');
    const h=await hash(e), prior=this.seen.get(e.id);
    if(prior){require(prior.eventHash===h,'事件 ID 冲突');return {...prior,replayed:true}}
    const d=e.data, t=e.type, id=e.order, old=this.orders.get(id);
    let s=old?copy(old):null;
    let receipt=null;
    require(e.actor!=='urn:demo:settlement'||t==='SETTLE','结算员不能兼任其他角色');
    if(t==='NEED'){
      require(!s&&text(d.goal)&&text(d.skill)&&text(d.criteria)&&/^[A-Z]{3}$/.test(d.currency)&&int(d.maxMinor)&&int(d.deadline)&&e.at<d.deadline,'需求不合格');
      s={state:'needed',buyer:e.actor,need:copy(d)};
    }else{
      require(s&&s.lastAt<=e.at&&e.at<=s.need.deadline,'无有效在途订单或已超时');
      const buyer=s.buyer;
      if(t==='OFFER'){
        require(s.state==='needed'&&e.actor!==buyer,'需要独立服务方');
        require(int(d.amountMinor)&&d.amountMinor>0&&d.amountMinor<=s.need.maxMinor,'超过需求预算');
        require(d.currency===s.need.currency&&text(d.deliverable)&&int(d.expires)&&e.at<d.expires&&d.expires<=s.need.deadline,'报价不合格');
        require(Array.isArray(d.allocations)&&d.allocations.length>0,'缺少分配约定');
        const who=new Set();let sum=0,provider=false;
        for(const a of d.allocations){
          require(text(a.recipient)&&a.recipient!==buyer&&a.recipient!=='urn:demo:settlement'&&!who.has(a.recipient)&&int(a.amountMinor)&&a.amountMinor>0&&text(a.evidence),'分配不合格');
          require(['provider','contributor','match','acceptance','public-good'].includes(a.role)&&((a.recipient===e.actor)===(a.role==='provider')),'分配角色不合格');
          who.add(a.recipient);sum+=a.amountMinor;provider ||= a.recipient===e.actor;
        }
        require(provider&&sum===d.amountMinor,'分配总额必须等于报价');
        Object.assign(s,{state:'offered',provider:e.actor,offer:copy(d),offerHash:h});
      }else if(t==='AUTHORIZE'){
        require(s.state==='offered'&&e.actor===buyer&&e.at<=s.offer.expires&&d.offerHash===s.offerHash,'授权、报价指纹或有效期不符');s.state='authorized';
      }else if(t==='DELIVER'){
        require(s.state==='authorized'&&e.actor===s.provider&&digest(d.artifactHash)&&text(d.evidence),'交付方或证据不符');s.state='delivered';s.artifactHash=d.artifactHash;
      }else if(t==='ACCEPT'){
        require(s.state==='delivered'&&e.actor===buyer&&e.actor!==s.provider&&d.artifactHash===s.artifactHash&&text(d.evidence),'禁止服务方自我验收，须独立买方及一致材料指纹');s.state='accepted';
      }else if(t==='SETTLE'){
        require(s.state==='accepted'&&e.actor==='urn:demo:settlement','订单未验收或已结算；禁止重复付款');
        require(d.currency===s.offer.currency&&d.amountMinor===s.offer.amountMinor&&canonical(d.allocations)===canonical(s.offer.allocations),'金额或分配改变');
        require(text(d.receiptId)&&!this.receipts.has(d.receiptId),'结算凭证已使用');
        receipt=d.receiptId;s.state='settled_simulated';s.receiptId=receipt;
      }else throw Error('演示不支持此事件');
    }
    s.lastAt=e.at;this.orders.set(id,s);if(receipt)this.receipts.add(receipt);
    const result={status:s.state,eventHash:h,order:id,mode:'simulation'};
    this.seen.set(e.id,result);this.history.push(copy(e));return copy(result);
  }
}
