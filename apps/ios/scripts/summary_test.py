"""Synthetic rows only for checking the metric denominator."""
import json, sys, unittest
from pathlib import Path
from summary import summary
folder = Path(sys.argv.pop(1))
samples = json.loads((folder/"rows.json").read_bytes())

class SummaryTest(unittest.TestCase):
    def report(self):
        r = samples[0]
        a = dict(sha=r["sha"],low=False,seconds=r["n"]/16000,chars=20,errors=1,ok=True,tailMS=2000)
        return dict(language="ko-KR",manifest="ab1be5654773b5e1240607625b8665efe876ea6b899cba4c4e2d27e6e70dff01",
                    planned=2,load=0,paced=True,platform="synthetic",status="finished",trials=[a,dict(a,ok=False,low=True)])
    def test_denominator(self):
        v=summary(self.report(),folder)
        self.assertIsNone(v["audience2s"])
        self.assertEqual(v["default"]["within2sASROnly"],1)
        self.assertEqual(v["low"]["failed"],1)
        self.assertIsNone(v["low"]["validCER"])
    def test_reject_wrong_row(self):
        r=self.report()
        r["trials"][0]["sha"]="invalid"
        with self.assertRaises(ValueError):
            summary(r,folder)
    def test_incomplete(self):
        r=self.report()
        r["trials"].pop()
        self.assertFalse(summary(r,folder)["comparable"])

if __name__=="__main__":
    unittest.main()
