"""Local landmark questions work on the HTTP server without optional agent packages."""

import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer

from serve import Handler


class LandmarkHTTPTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def request(self, payload=None, origin=None):
        port = self.server.server_port
        connection = HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            if payload is None:
                connection.request("GET", "/api/status")
            else:
                connection.request("POST", "/api/landmark", json.dumps(payload), {
                    "Content-Type": "application/json",
                    "Origin": origin or f"http://127.0.0.1:{port}",
                })
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def test_offline_location_and_followup(self):
        status, body = self.request()
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body).get("landmark_lookup"))
        status, body = self.request({"question": "i wanna know about the road in front of pavilion mall"})
        self.assertEqual(status, 200, body[:200])
        location = json.loads(body)
        self.assertIn("Jalan Bukit Bintang", location["answer"])
        self.assertEqual(location["place_context"]["street"], "Jalan Bukit Bintang")
        status, body = self.request({"question": "let me know what roads available",
                                     "place_context": location["place_context"]})
        self.assertEqual(status, 200, body[:200])
        nearby = json.loads(body)
        self.assertEqual(nearby["place_context"]["place_id"], location["place_context"]["place_id"])
        self.assertIn("Jalan Raja Chulan", nearby["answer"])
        self.assertNotIn("result", nearby)
        status, body = self.request({"question": "Close that road on Saturday",
                                     "place_context": nearby["place_context"]})
        self.assertEqual(status, 200, body[:200])
        self.assertEqual(json.loads(body)["planning_question"], "Close Jalan Bukit Bintang on Saturday")

    def test_lookup_validates_input_and_origin(self):
        for payload in ({"question": " "}, {"question": "x" * 4001},
                        {"question": "Roads?", "place_context": []}):
            with self.subTest(payload=str(payload)[:60]):
                self.assertEqual(self.request(payload)[0], 400)
        self.assertEqual(self.request({"question": "Roads?"}, origin="http://example.org")[0], 403)
        other_origin = f"http://localhost:{self.server.server_port}"
        self.assertEqual(self.request({"question": "Roads?"}, origin=other_origin)[0], 403)


if __name__ == "__main__":
    unittest.main()
