// ZLOP lifecycle prototype v0.2.0, MIT. Synthetic simulation, no money movement.
import {DemoLedger,hash} from './settlement-engine.mjs';

const ROOT='urn:demo:zhi', CHILD='urn:demo:ying', VAULT='urn:demo:public-vault', FRIEND='urn:demo:friend';
const DESIGN='urn:demo:designer', TEACH='urn:demo:teacher', MATCH='urn:demo:matcher', EDIT='urn:demo:editor';
const BUY1='urn:demo:learner-1', BUY2='urn:demo:learner-2';
const INITIAL={ [VAULT]:2000,[FRIEND]:500,[BUY1]:19900,[BUY2]:5000,[DESIGN]:0,[TEACH]:0,[MATCH]:0,[EDIT]:0 };
const demand1={id:'demand-zhi',agent:ROOT,buyer:BUY1,skill:'teach.zhi',goal:'学习如何判断 AI 建议',total:19900,criteria:'教学材料+新情境自测',deliverable:'智的教学练习',allocations:[{recipient:ROOT,amountMinor:6900,role:'provider',evidence:'组织并交付教学服务'},{recipient:TEACH,amountMinor:12000,role:'contributor',evidence:'专业教学交付'},{recipient:MATCH,amountMinor:1000,role:'match',evidence:'实际需求匹配'}]};
const demand2={id:'demand-ying',agent:CHILD,buyer:BUY2,skill:'story.zhi',goal:'需要一段可复用的判断练习短剧',total:5000,criteria:'一段完整情境短剧',deliverable:'短剧情境练习',allocations:[{recipient:CHILD,amountMinor:3500,role:'provider',evidence:'短剧成果与交付'},{recipient:EDIT,amountMinor:1500,role:'contributor',evidence:'剪辑交付'}]};
const internal={id:'commission-diagram',agent:DESIGN,buyer:ROOT,skill:'diagram.zhi',goal:'补充判断步骤图解',total:1000,criteria:'公开教学图解',deliverable:'教学图解（示例）',allocations:[{recipient:DESIGN,amountMinor:1000,role:'provider',evidence:'已验收图解'}]};
const must=(condition,message)=>{if(!condition)throw Error(message)};
const copy=x=>JSON.parse(JSON.stringify(x));
const balanceTotal=b=>Object.values(b).reduce((a,n)=>a+n,0);
const allocationSum=a=>a.reduce((s,x)=>s+x.amountMinor,0);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const isExternalBuyer=id=>id===BUY1||id===BUY2;
function finish(w){conserve(w);for(const u of Object.values(w.units))Object.freeze(u.center);return w;}
const title=id=>({[ROOT]:'智',[CHILD]:'影灵'}[id]||id);
function unit(id,kind,skill,goal,parent=null){
  return {center:Object.freeze({id,kind,skill,goal,parent}),yin:{memories:0,earned:0,cost:0,seeded:0},yang:{satisfied:0,children:[],placements:0},policy:{reserve:500,maxGrowth:2000,shareBps:5000}};
}
function record(state,name,detail){state.journal.push({index:state.journal.length+1,name,detail})}
function transfer(state,from,to,amount){
  must(from!==to&&positive(amount)&&Number.isSafeInteger(state.balances[from])&&state.balances[from]>=amount,'资金不足或自我转账');
  state.balances[from]-=amount;state.balances[to]=(state.balances[to]||0)+amount;
}
export function newWorld(){
  return {mode:'simulation',version:'0.2.0',units:{},balances:{...INITIAL},journal:[],used:[],externalRevenue:0,fulfilled:0,capital:0,internalSpend:0,childSeed:0,round:0,waiting:false};
}
// 核心一：生命。只诞生一次，赋予稳定中心、独立资源和有限决策规则。
export function ignite(world){
  must(world.mode==='simulation'&&!world.units[ROOT],'生命已存在，不重复点亮');
  const w=copy(world);w.units[ROOT]=unit(ROOT,'word','teach.zhi','让判断能力服务真实学习需求');
  transfer(w,VAULT,ROOT,2000);w.capital=2000;
  record(w,'生命诞生','公共金库模拟赠予 ¥20；身份「智」成立。赠与不是营收。');
  return finish(w);
}
function addLight(world){
  must(world.units[ROOT]&&!world.friendLit,'生命尚未成立或已记录此支持');
  const w=copy(world);transfer(w,FRIEND,ROOT,500);w.friendLit=true;w.capital+=500;
  record(w,'人人加亮','另一位支持者赠予 ¥5；不取得永久收益权，也不记营收。');
  return finish(w);
}
function candidates(w,available,agent){
  const u=w.units[agent];if(!u)return [];
  return available.filter(d=>d.agent===agent&&d.skill===u.center.skill&&d.buyer!==agent&&isExternalBuyer(d.buyer)&&!w.used.includes(d.id)&&w.balances[d.buyer]>=d.total&&allocationSum(d.allocations)===d.total)
    .sort((a,b)=>a.id.localeCompare(b.id));
}
// 中心只在自己有能力、买方预算足够且需求尚未履行时选择；没有需求即等待。
export function choose(world,available){
  for(const id of [CHILD,ROOT]){const list=candidates(world,available,id);if(list.length)return {agent:id,demand:list[0]}}
  return null;
}
async function settle(w,d,kind){
  must(!w.used.includes(d.id)&&d.buyer!==d.agent&&w.balances[d.buyer]>=d.total,'重复、关联或资金不足');
  must(allocationSum(d.allocations)===d.total,'分配不守恒');
  const ledger=new DemoLedger(), base={version:'0.1.0',mode:'simulation',order:d.id};
  const e=(type,n,actor,data)=>({...base,id:d.id+'-'+n,type,actor,at:n*10,data});
  const a=await ledger.apply(e('NEED',1,d.buyer,{goal:d.goal,skill:d.skill,currency:'CNY',maxMinor:d.total,deadline:100,criteria:d.criteria}));
  const offer=await ledger.apply(e('OFFER',2,d.agent,{amountMinor:d.total,currency:'CNY',deliverable:d.deliverable,expires:80,allocations:d.allocations}));
  await ledger.apply(e('AUTHORIZE',3,d.buyer,{offerHash:offer.eventHash}));
  const artifactHash=await hash({demand:d.id,artifact:d.deliverable});
  await ledger.apply(e('DELIVER',4,d.agent,{artifactHash,evidence:'synthetic artifact'}));
  await ledger.apply(e('ACCEPT',5,d.buyer,{artifactHash,evidence:'synthetic acceptance'}));
  const result=await ledger.apply(e('SETTLE',6,'urn:demo:settlement',{currency:'CNY',amountMinor:d.total,allocations:d.allocations,receiptId:'sim-'+d.id}));
  must(result.status==='settled_simulated','未通过独立验收');
  for(const x of d.allocations)transfer(w,d.buyer,x.recipient,x.amountMinor);
  w.used.push(d.id);
  if(kind==='external'){
    w.externalRevenue+=d.total;w.fulfilled++;
    const u=w.units[d.agent];u.yin.earned+=d.allocations.find(x=>x.recipient===d.agent).amountMinor;
    u.yin.memories++;u.yang.satisfied++;u.yang.placements++;
    record(w,'阳鱼眼：对外成交',title(d.agent)+'满足模拟外部需求「'+d.goal+'」，独立验收并分发；外部新增支付 ¥'+(d.total/100)+'。');
  }else{
    w.internalSpend+=d.total;w.units[d.buyer].yin.cost+=d.total;w.units[d.buyer].yin.memories++;
    record(w,'阴鱼眼：向内积累','「智」自主委托设计者产出图解，验收支出 ¥10，沉淀可再次利用的知识。内部划拨不是新营收。');
  }
  record(w,'验收凭证',result.eventHash);
}
function seedChild(w){
  const u=w.units[ROOT], net=u.yin.earned-u.yin.cost-u.yin.seeded;
  const budget=Math.min(u.policy.maxGrowth,Math.floor(Math.max(0,net)*u.policy.shareBps/10000),w.balances[ROOT]-u.policy.reserve);
  if(budget<=0||w.units[CHILD])return;
  w.units[CHILD]=unit(CHILD,'video','story.zhi','让图文知识变成独立的短剧服务',ROOT);
  transfer(w,ROOT,CHILD,budget);u.yin.seeded+=budget;u.yang.children.push(CHILD);w.childSeed+=budget;
  record(w,'生命再生长','「智」在预算与保留金约束下，自主从已实现净收入拨 ¥'+(budget/100)+'，孵化独立的影灵。分发不是新的营业额。');
}
// 核心二：生长。中心不变，内外两个鱼眼交替更新；没有合格需求则不花钱。
export async function grow(world, available=[demand1,demand2]){
  must(world.mode==='simulation'&&world.units[ROOT],'须先点亮生命');
  const found=choose(world,available);let w=copy(world);
  if(!found){w.waiting=true;record(w,'守候','没有新的合格需求，保留资源，不空转。');conserve(w);return w}
  const {agent,demand}=found, u=w.units[agent];
  if(agent===ROOT&&!w.used.includes(internal.id)){
    if(!w.friendLit)w=addLight(w);
    must(w.balances[ROOT]-internal.total>=u.policy.reserve,'保留金不足，先等待');
    await settle(w,internal,'internal');
  }
  record(w,'中心自主决定',title(agent)+'选择与自己的技能及目标相符的需求，按报价和预算行动。');
  await settle(w,demand,'external');
  if(agent===ROOT)seedChild(w);
  w.round++;w.waiting=false;return finish(w);
}
export function conserve(w){
  must(balanceTotal(w.balances)===balanceTotal(INITIAL)&&Object.values(w.balances).every(n=>Number.isSafeInteger(n)&&n>=0),'资金守恒或非负约束失败');
  return true;
}
export const examples={root:ROOT,child:CHILD,demands:[demand1,demand2],initialTotal:balanceTotal(INITIAL)};
