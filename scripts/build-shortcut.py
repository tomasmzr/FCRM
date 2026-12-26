#!/usr/bin/env python3
"""Genera public/FCRM.shortcut (firmado por Apple con `shortcuts sign`).
Uso: build-shortcut.py URL_SUPABASE ANON_KEY [salida]
La clave personal NO va adentro: el atajo la pregunta al instalarse."""
import plistlib, subprocess, sys, tempfile, pathlib, uuid

url, anon = sys.argv[1].rstrip('/'), sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else str(pathlib.Path(__file__).parent.parent / 'public/FCRM.shortcut')
OBJ = '\ufffc'

def ref(uid, name): return {'Type': 'ActionOutput', 'OutputUUID': uid, 'OutputName': name}
def prop(name): return {'Type': 'Variable', 'VariableName': 'Repeat Item',
    'Aggrandizements': [{'Type': 'WFPropertyVariableAggrandizement', 'PropertyName': name}]}
def date_prop(name):
    p = prop(name)
    p['Aggrandizements'].append({'Type': 'WFDateFormatVariableAggrandizement', 'WFDateFormatStyle': 'Custom', 'WFDateFormat': 'yyyy-MM-dd'})
    return p
def text(*parts):
    s, att = '', {}
    for p in parts:
        if isinstance(p, dict):
            att['{%d, 1}' % len(s)] = p
            s += OBJ
        else: s += p
    return {'Value': {'string': s, 'attachmentsByRange': att}, 'WFSerializationType': 'WFTextTokenString'}
def attach(r): return {'Value': r, 'WFSerializationType': 'WFTextTokenAttachment'}
def fields(items): return {'WFSerializationType': 'WFDictionaryFieldValue', 'Value': {'WFDictionaryFieldValueItems': [
    {'WFItemType': 0, 'WFKey': text(k), 'WFValue': v} for k, v in items]}}
def action(name, **p): return {'WFWorkflowActionIdentifier': 'is.workflow.actions.' + name, 'WFWorkflowActionParameters': p}
uid = lambda: str(uuid.uuid4()).upper()

key, people, group, run, item = (uid() for _ in range(5))
def post(rpc, **values): return action('downloadurl', UUID=uid(), WFURL=url + '/rest/v1/rpc/' + rpc, WFHTTPMethod='POST',
    ShowHeaders=True, WFHTTPHeaders=fields([('apikey', text(anon))]), WFHTTPBodyType='JSON', WFJSONValues=fields(values.items()))
common = {'p_token': text(ref(key, 'Text')), 'p_run': text(ref(run, 'Random Number'))}

wf = {
    'WFWorkflowClientVersion': '2605.0.5', 'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 463140863, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowTypes': [], 'WFWorkflowInputContentItemClasses': [],
    'WFWorkflowImportQuestions': [{'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText',
        'DefaultValue': '', 'Text': 'Pegá la clave que creaste en FCRM, en Ajustes.'}],
    'WFWorkflowActions': [
        action('gettext', UUID=key, WFTextActionText=''),
        action('number.random', UUID=run, WFRandomNumberMinimum='1', WFRandomNumberMaximum='999999999'),
        action('filter.contacts', UUID=people),
        # Un envío por contacto: con la lista entera iOS falla al pedir permiso (visto en 27.2.1).
        # El último envío no puede usar nada derivado de la lista, ni siquiera la cantidad.
        action('repeat.each', GroupingIdentifier=group, WFControlFlowMode=0, WFInput=attach(ref(people, 'Contacts'))),
        action('gettext', UUID=item, WFTextActionText=text('@@C@@', prop('Name'), '@@P@@', prop('Phone Numbers'), '@@B@@', date_prop('Birthday'))),
        post('fcrm_sync_part', **common, p_contacts=text(ref(item, 'Text'))),
        action('repeat.each', GroupingIdentifier=group, WFControlFlowMode=2, UUID=uid()),
        post('fcrm_sync_finish', **common),
    ],
}
with tempfile.TemporaryDirectory() as d:
    f = pathlib.Path(d) / 'FCRM.shortcut'
    f.write_bytes(plistlib.dumps(wf, fmt=plistlib.FMT_BINARY))
    subprocess.run(['shortcuts', 'sign', '--mode', 'anyone', '--input', str(f), '--output', out], check=True)
print('Listo:', out)
