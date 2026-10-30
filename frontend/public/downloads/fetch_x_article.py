#!/usr/bin/env python3
"""Save X's original Article structure using the installed twitter-cli client.

No media analysis, posts, or credential export. The normal `twitter article`
output has already discarded some source fields, so capture before parsing.
"""
import argparse
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tweet", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    from twitter_cli.cli import _get_client, _normalize_tweet_id
    from twitter_cli.config import load_config
    client = _get_client(load_config(), quiet=True)
    request = client._graphql_get
    responses = []

    def capture(*positional, **keywords):
        response = request(*positional, **keywords)
        responses.append(response)
        return response

    client._graphql_get = capture
    client.fetch_article(_normalize_tweet_id(args.tweet))
    if len(responses) != 1:
        raise ValueError("Unexpected source response; check the provider before archiving")
    result = responses[0]["data"]["tweetResult"]["result"]
    if result.get("__typename") == "TweetWithVisibilityResults":
        result = result["tweet"]
    article = result["article"]["article_results"]["result"]
    if not article.get("content_state", {}).get("blocks"):
        raise ValueError("X did not return the original content blocks")
    target = Path(args.output)
    target.write_text(json.dumps(article, ensure_ascii=False), encoding="utf-8")
    target.chmod(0o600)
    print(json.dumps({"title": article.get("title"), "blocks": len(article["content_state"]["blocks"]),
                      "media": len(article.get("media_entities", []))}, ensure_ascii=False))


if __name__ == "__main__":
    main()
