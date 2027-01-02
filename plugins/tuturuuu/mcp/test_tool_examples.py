"""Runs the examples both MCP servers share against the local server; no CLI or network calls."""
import asyncio
import json
from pathlib import Path
import unittest

from bridge import ReadBridge

SHARED = json.loads(Path(__file__).with_name("tool-examples.json").read_text(encoding="utf-8"))
ACTOR = "00000000-0000-4000-8000-0000000000aa"


def run(args):
    """Answers like the CLI, with fields that no tool may return."""
    if args[0] == "whoami":
        return {"loggedIn": True, "user": {"id": ACTOR}}
    if args[0] == "workspaces":
        return [{**row, "email": "private"} for row in SHARED["workspaces"]]
    workspace, limit, offset = args[3], int(args[5]), int(args[7])
    rows = SHARED["tasks"].get(workspace, [])[offset:offset + limit]
    return {"tasks": [{**row, "workspace_id": workspace, "description": "private"} for row in rows]}


class ToolExampleTests(unittest.TestCase):
    def test_local_server_gives_the_shared_answers(self):
        from mcp.server.fastmcp.exceptions import ToolError
        from server import create_server

        server = create_server(ReadBridge(
            run, lambda actor: {"hiddenWorkspaceIds": SHARED["hiddenWorkspaceIds"]}))

        async def verify():
            self.assertEqual({tool.name for tool in await server.list_tools()},
                             {example["tool"] for example in SHARED["examples"]})
            for tool in await server.list_tools():
                self.assertIs(tool.inputSchema["additionalProperties"], False)
                if tool.name != "get_workspace_navigation":
                    self.assertIn('"maxLength": 200', json.dumps(tool.outputSchema))
            for example in SHARED["examples"]:
                with self.subTest(example["name"]):
                    call = server.call_tool(example["tool"], example["arguments"])
                    if example.get("error"):
                        with self.assertRaises(ToolError):
                            await call
                    else:
                        _, structured = await call
                        self.assertEqual(structured, example["result"])

        asyncio.run(verify())


if __name__ == "__main__":
    unittest.main()
