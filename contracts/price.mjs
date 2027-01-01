/* 가격 계산의 기준. 서버·앱·키오스크가 같은 결과를 내야 한다. 금액은 원 단위 정수.
   selection = {itemId, options:{[groupId]:[optionId,…]}, quantity}
   한 줄 금액 = (상품값 + 지금 보이는 묶음에서 고른 선택지의 추가 금액 합) × 수량 */
/* 보이는 조건은 모두 맞아야 한다. 이 상품에 없는 묶음을 가리키는 조건은 보지 않는다
   (‘얼음’은 온도가 ‘차갑게’일 때 보이지만, 온도를 고르지 않는 에이드에서는 늘 보인다) */
const met=(when,options,item)=>!when||when.every(w=>!item.groupIds.includes(w.groupId)||(options[w.groupId]||[]).some(o=>w.optionIds.includes(o)));

/** 지금 보여 줄 선택 묶음. 조건이 맞지 않는 묶음과 선택지는 빠진다 */
export function visibleGroups(catalog,itemId,options={}){
 const item=catalog.items.find(i=>i.itemId===itemId);if(!item)return null;
 return item.groupIds.map(id=>catalog.groups.find(g=>g.groupId===id)).filter(g=>met(g.visibleWhen,options,item))
  .map(g=>({...g,options:g.options.filter(o=>met(o.visibleWhen,options,item))}));
}

/** 담을 수 있는 선택인지 확인하고 금액을 돌려준다. {ok, unitPriceWon, lineAmountWon, options} 또는 {ok:false, errors} */
export function priceSelection(catalog,{itemId,options={},quantity=1},stock=[]){
 const item=catalog.items.find(i=>i.itemId===itemId);if(!item)return {ok:false,errors:[{field:'itemId',code:'ITEM_NOT_FOUND'}]};
 const errors=[],sold=k=>stock.some(s=>s.targetKey===k&&s.soldOut),groups=visibleGroups(catalog,itemId,options),kept={};let unit=item.priceWon;
 if(sold('item:'+itemId))errors.push({field:'itemId',code:'SOLD_OUT'});
 for(const g of groups){
  const picked=options[g.groupId]||[];
  if(new Set(picked).size<picked.length)errors.push({field:`options.${g.groupId}`,code:'INVALID_REQUEST'});
  if(picked.length<g.min)errors.push({field:`options.${g.groupId}`,code:'OPTION_REQUIRED'});
  if(picked.length>g.max)errors.push({field:`options.${g.groupId}`,code:'OPTION_LIMIT'});
  for(const id of picked){const o=g.options.find(o=>o.optionId===id);
   if(!o)errors.push({field:`options.${g.groupId}`,code:'OPTION_NOT_FOUND'});
   else{if(sold(`option:${g.groupId}:${id}`))errors.push({field:`options.${g.groupId}`,code:'SOLD_OUT'});unit+=o.priceDeltaWon}}
  /* 안 골라도 되는 묶음의 기본값(얼음 보통, 일반 우유)은 적지 않는다. 그래야 같은 메뉴가 한 줄로 합쳐진다 */
  if(picked.length&&!(g.min===0&&picked.length===1&&picked[0]===g.defaultOptionId))kept[g.groupId]=[...new Set(picked)].sort();
 }
 if(!Number.isInteger(quantity)||quantity<1)errors.push({field:'quantity',code:'QUANTITY_LIMIT'});
 if(quantity>item.maxQuantity)errors.push({field:'quantity',code:'QUANTITY_LIMIT'});
 /* 보이지 않는 묶음에 남은 값은 버린다. 단품으로 바꾸면 세트 음료가 사라지는 것과 같다 */
 return errors.length?{ok:false,errors}:{ok:true,unitPriceWon:unit,lineAmountWon:unit*quantity,options:kept};
}

/** 같은 줄인지 비교하는 값. 상품과 고른 것이 같으면 수량만 합친다 */
export const optionsKey=options=>Object.keys(options).sort().map(g=>`${g}=${[...options[g]].sort().join('+')}`).join('&');
