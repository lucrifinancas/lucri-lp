"""Validate browser fixtures against the actual collector and dashboard, without credentials or writes."""
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
from types import SimpleNamespace, ModuleType
import unittest
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
TRAFEGO = ROOT.parent / 'trafego'
SOURCE = (TRAFEGO / 'scripts/forms_v2.py').read_text()
EVENTS = Path(os.environ.get('TRACKING_EVENTS', '/tmp/lucri-lp-tracking-events.json'))
DAY = '2026-12-15'


def collector(patched):
    """Load the real pure collector in memory; apply only the delivered event-name change."""
    source = SOURCE
    if patched:
        before = "'step': 'quiz_step_view', 'lead': 'generate_lead'"
        assert source.count(before) == 1
        source = source.replace(before, "'step': 'quiz_step_answer', 'lead': 'generate_lead'", 1)
    module = ModuleType('fixture_forms_v2')
    exec(compile(source, str(TRAFEGO / 'scripts/forms_v2.py'), 'exec'), module.__dict__)
    return module


class Reports:
    """GA4 Data API simulator filters only captured events; no reconstruction from page views."""
    ENDPOINT = 'https://example.invalid/{property_id}'
    property_id = 'fixture'

    def __init__(self, events):
        """Keep all anonymous browser events and record the actual collector queries."""
        self.events, self.calls = events, []
        self.session = SimpleNamespace(post=self.post)

    def post(self, url, **kwargs):
        """Apply exact real host/version/event/path filters, returning grouped eventCount rows."""
        body = kwargs['json']
        self.calls.append(body)
        dimensions = [entry['name'] for entry in body['dimensions']]
        filters = {entry['filter']['fieldName']: entry['filter']['stringFilter']['value']
                   for entry in body['dimensionFilter']['andGroup']['expressions']}
        grouped = {}
        for event in self.events:
            parsed = urlparse(event['url'])
            values = {**{'customEvent:' + k: str(v) for k, v in event['params'].items()},
                      'hostName': parsed.hostname, 'pagePath': parsed.path, 'eventName': event['event']}
            if any(values.get(key) != value for key, value in filters.items()):
                continue
            key = tuple(values.get(dimension, '(not set)') for dimension in dimensions)
            grouped[key] = grouped.get(key, 0) + 1
        payload = {'rowCount': len(grouped), 'rows': [
            {'dimensionValues': [{'value': value} for value in key], 'metricValues': [{'value': str(count)}]}
            for key, count in grouped.items()]}
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: payload)


class TrackingContractTests(unittest.TestCase):
    """Separate views, completed answers, verified outcomes and intentionally unknown history."""

    @classmethod
    def setUpClass(cls):
        """Require a successful fresh browser run; do not manufacture missing fixture events."""
        cls.events = json.loads(EVENTS.read_text())
        cls.current, cls.next = collector(False), collector(True)

    def test_patch_applies_to_current_collector(self):
        """Validate the supplied patch without modifying the traffic project."""
        subprocess.run(['patch', '--dry-run', '-p1', '-d', str(TRAFEGO)],
                       input=(ROOT / 'docs/trafego-quiz-step-answer.patch').read_text(), text=True, check=True,
                       stdout=subprocess.PIPE)
        self.assertEqual(self.current.FORMS['lucri_lp']['step'], 'quiz_step_view')
        self.assertEqual(self.next.FORMS['lucri_lp']['step'], 'quiz_step_answer')
        self.assertEqual(self.current.FORMS['lucri_typeform'], self.next.FORMS['lucri_typeform'])

    def test_browser_answers_and_outcomes_match_the_real_collector(self):
        """Five normal paths cover all four revenue bands and both investment answers."""
        row = self.next.collect(Reports(self.events), DAY, 'lucri_lp', DAY)
        self.assertEqual([row[key] for key in ('nome', 'whatsapp', 'empresa', 'desafio', 'faturamento')], [5]*5)
        expected = {'conclusoes': 5, 'leads_qualificados': 4, 'nao_leads': 1, 'investimento': 2,
                    'ate_30_mil': 2, 'acima_30_mil': 3, 'investimento_sim': 1, 'investimento_nao': 1,
                    'lead_ate_30_mil': 1, 'nao_lead_ate_30_mil': 1, 'lead_acima_30_mil': 3}
        for key, value in expected.items(): self.assertEqual(row[key], value, key)
        self.assertEqual(row['collection_status'], 'measured')
        self.assertEqual(set(row), set(self.next.FIELDS))

    def test_views_never_become_completed_answers(self):
        """A question displayed without confirmation remains unknown, not an inferred answer."""
        views = [event for event in self.events if event['event'] == 'quiz_step_view']
        row = self.next.collect(Reports(views), DAY, 'lucri_lp', DAY)
        self.assertIsNone(row['nome']); self.assertIsNone(row['faturamento']); self.assertIsNone(row['conclusoes'])

    def test_unversioned_direct_visits_do_not_supply_qualification(self):
        """Legacy page-triggered events without the V2 receipt are excluded by exact filters."""
        events = [{'event': name, 'url': 'https://lp.lucrifinancas.com.br/' + path, 'params': {}}
                  for name, path in [('generate_lead', 'obrigado'), ('lp_nao_lead', 'nao-lead')]]
        row = self.next.collect(Reports(events), DAY, 'lucri_lp', DAY)
        self.assertEqual(row['collection_status'], 'not_observed')
        self.assertIsNone(row['leads_qualificados']); self.assertIsNone(row['nao_leads'])

    def test_no_activation_or_historical_day_produces_no_query(self):
        """Never backfill an unobserved period or silently activate collection."""
        reports = Reports(self.events)
        self.assertIsNone(self.next.collect(reports, DAY, 'lucri_lp', None))
        self.assertIsNone(self.next.collect(reports, '2026-12-14', 'lucri_lp', DAY))
        self.assertEqual(reports.calls, [])

    def test_dashboard_accepts_native_rows_without_reconstructing_missing_data(self):
        """Exercise the actual dashboard aggregation and expose its pending semantics label."""
        row = self.next.collect(Reports(self.events), DAY, 'lucri_lp', DAY)
        path = (ROOT.parent / 'lucri-dashboard/app/form-metrics.mjs').as_uri()
        script = f"import {{prepareFormMetrics}} from {json.dumps(path)}; let input=''; for await(const chunk of process.stdin) input+=chunk; console.log(JSON.stringify(prepareFormMetrics(JSON.parse(input),'lucri_lp')));"
        result = subprocess.run(['node', '--input-type=module', '-e', script], input=json.dumps([row]),
                                capture_output=True, text=True, check=True)
        model = json.loads(result.stdout)
        self.assertEqual((model['qualified'], model['rejected'], model['conclusions']), (4, 1, 5))
        self.assertEqual(model['upTo30k']['investment'], {'yes': 1, 'no': 1})
        self.assertEqual(model['stepSemantics'], 'unverified')  # Documented, not silently relabelled.

    def test_markup_styles_text_and_unrelated_assets_are_preserved(self):
        """Compare HEAD markup excluding scripts/comments; no form UI or CSS is rewritten."""
        def static(html):
            html = re.sub(r'<script\b[^>]*>[\s\S]*?</script>', '', html, flags=re.I)
            html = re.sub(r'<!--[\s\S]*?-->', '', html)
            return re.sub(r'\s+', ' ', html).strip()
        for name in ('index.html', 'obrigado.html'):
            original = subprocess.check_output(['git', 'show', 'HEAD:' + name], cwd=ROOT).decode('utf-8')
            self.assertEqual(static(original), static((ROOT / name).read_text()), name)


if __name__ == '__main__':
    unittest.main(verbosity=2)
