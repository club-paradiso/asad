"""Parser fixtures only. No comparative results are written."""

import csv
import hashlib
import tempfile
import unittest
from pathlib import Path

from pair import audit, columns, create, schedule


class TestPair(unittest.TestCase):
    def test_input_contract(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp, "synthetic.csv")
            create(path)
            with self.assertRaisesRegex(ValueError, "Missing WAV"):
                audit(path)
            rows = [
                x
                + [
                    hashlib.sha256(x[0].encode()).hexdigest(),
                    "1",
                    "111",
                    "1",
                    "1",
                    "0",
                    "0",
                ]
                for x in schedule()
            ]

            def save():
                with path.open("w", newline="", encoding="utf-8-sig") as raw:
                    out = csv.writer(raw)
                    out.writerow(columns)
                    out.writerows(rows)

            save()
            for record in audit(path)["observations"].values():
                self.assertEqual(record["visible"], 12)
                self.assertEqual(record["median_visible_ms"], 111)
            rows[1][4] = "1" * 64
            save()
            with self.assertRaisesRegex(ValueError, "Unpaired audio"):
                audit(path)
            rows.pop()
            save()
            with self.assertRaisesRegex(ValueError, "Changed or missing"):
                audit(path)


if __name__ == "__main__":
    unittest.main()
