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

key, people, group, rep, joined = (uid() for _ in range(5))
wf = {
    'WFWorkflowClientVersion': '2605.0.5', 'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 463140863, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowTypes': [], 'WFWorkflowInputContentItemClasses': [],
    'WFWorkflowImportQuestions': [{'ActionIndex': 0, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText',
        'DefaultValue': '', 'Text': 'Pegá la clave que creaste en FCRM, en Ajustes.'}],
    'WFWorkflowActions': [
        action('gettext', UUID=key, WFTextActionText=''),
        action('filter.contacts', UUID=people),
        action('repeat.each', GroupingIdentifier=group, WFControlFlowMode=0, WFInput=attach(ref(people, 'Contacts'))),
        action('gettext', UUID=uid(), WFTextActionText=text('@@C@@', prop('Name'), '@@P@@', prop('Phone Numbers'))),
        action('repeat.each', GroupingIdentifier=group, WFControlFlowMode=2, UUID=rep),
        action('text.combine', UUID=joined, WFTextSeparator='New Lines', text=attach(ref(rep, 'Repeat Results'))),
        action('downloadurl', UUID=uid(), WFURL=url + '/rest/v1/rpc/fcrm_sync_contacts', WFHTTPMethod='POST', ShowHeaders=True,
            WFHTTPHeaders=fields([('apikey', text(anon))]), WFHTTPBodyType='JSON',
            WFJSONValues=fields([('p_token', text(ref(key, 'Text'))), ('p_contacts', text(ref(joined, 'Combined Text')))])),
    ],
}
with tempfile.TemporaryDirectory() as d:
    f = pathlib.Path(d) / 'FCRM.shortcut'
    f.write_bytes(plistlib.dumps(wf, fmt=plistlib.FMT_BINARY))
    subprocess.run(['shortcuts', 'sign', '--mode', 'anyone', '--input', str(f), '--output', out], check=True)
print('Listo:', out)
