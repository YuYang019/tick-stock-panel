"""Map CLI arguments to Core API requests and machine-readable output."""

import argparse
import json
import os
import re
import sys

from .http import DEFAULT_ORIGIN, Client, CliError, invalid_response

GROUPS = ('close_year', 'close_quarter', 'account', 'market', 'symbol')


class Parser(argparse.ArgumentParser):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, allow_abbrev=False, **kwargs)

    def error(self, _message):
        # Argparse errors may repeat arguments, including accidental credentials.
        raise CliError(2, 'USAGE', 'Invalid arguments. Run the command with --help.')


def _format_options(parser):
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--format', choices=('json', 'jsonl'), default=argparse.SUPPRESS)
    group.add_argument('--jsonl', dest='format', action='store_const', const='jsonl',
                       default=argparse.SUPPRESS, help='Alias for --format jsonl.')


def _dataset(text):
    if not re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_.-]*', text):
        raise argparse.ArgumentTypeError('Expected a catalog dataset identifier.')
    return text


def _snapshot_id(text):
    if not re.fullmatch(r'[0-9a-f]{32}', text):
        raise argparse.ArgumentTypeError('Expected a Core snapshot identifier.')
    return text


def _positive_int(text):
    number = int(text)
    if number < 1:
        raise argparse.ArgumentTypeError('Expected a positive integer.')
    return number


def _parser():
    root = Parser(prog='tsp', description='Query the Tick Stock Panel Core API.')
    _format_options(root)
    commands = root.add_subparsers(dest='command', required=True)

    def add(command, path, *, fields=(), paginate=False, post=False):
        parts = command.split()
        if len(parts) == 2:
            group, leaf = parts
            if group not in subcommands:
                subcommands[group] = commands.add_parser(group).add_subparsers(required=True)
            parser = subcommands[group].add_parser(leaf)
        else:
            parser = commands.add_parser(parts[0])
        _format_options(parser)
        parser.set_defaults(path=path, fields=fields, post=post)
        for field in fields:
            if field == 'group_by':
                parser.add_argument('--group-by', required=True, choices=GROUPS)
            elif field == 'compact':
                parser.add_argument('--compact', action='store_const', const='true',
                                    help='Omit long series and rule evidence lists.')
            elif field == 'closed':
                parser.add_argument('--closed', nargs='?', const='true', choices=('true', 'false'),
                                    help='Only closed (true) or only open (false) cycles.')
            else:
                parser.add_argument('--' + field.replace('_', '-'))
        if paginate:
            parser.add_argument('--cursor', help='Opaque next_cursor from a previous page.')
            parser.add_argument('--limit', type=_positive_int, help='Requested page size.')
            parser.add_argument('--all-pages', action='store_true', help='Follow next_cursor until exhausted.')
            parser.set_defaults(fields=(*fields, 'cursor', 'limit'))
        return parser

    subcommands = {}
    add('catalog list', '/catalog')
    add('schema show', '/schema/{dataset}').add_argument('dataset', type=_dataset)
    filters = ('start', 'end', 'account_id', 'symbol', 'market', 'status', 'outcome')
    scope = (*filters, 'snapshot_id')
    add('snapshot create', '/snapshots', fields=filters, post=True)
    add('snapshot list', '/snapshots', paginate=True)
    add('snapshot show', '/snapshots/{snapshot_id}').add_argument('snapshot_id', type=_snapshot_id)
    add('ledger summary', '/ledger/summary', fields=('group_by', *scope))
    add('ledger performance', '/ledger/performance', fields=('compact', *scope))
    add('ledger behaviors', '/ledger/behaviors', fields=('compact', *scope))
    add('ledger equity', '/ledger/equity', fields=('account_id', 'start', 'end', 'snapshot_id'), paginate=True)
    add('ledger strategy-matches', '/ledger/strategy-matches', fields=('strategy_id', 'compact', *scope))
    add('ledger features', '/ledger/features', fields=('closed', 'cycle_id', *scope), paginate=True)
    add('ledger cycles', '/ledger/cycles', fields=('closed', 'cycle_id', *scope), paginate=True)
    add('ledger fills', '/ledger/fills', fields=('closed', 'cycle_id', *scope), paginate=True)
    add('ledger executions', '/ledger/executions', fields=('closed', 'cycle_id', *filters), paginate=True)
    add('market align', '/market/align', fields=('snapshot_id',), paginate=True)
    add('quality gaps', '/quality/gaps', fields=('snapshot_id', 'dataset'), paginate=True)
    add('instruments', '/instruments', fields=('symbol', 'asset_type', 'snapshot_id'), paginate=True)
    add('bars daily', '/bars/daily', fields=('symbol', 'asset_type', 'start', 'end', 'snapshot_id'), paginate=True)
    add('financial history', '/financial/history', fields=('symbol', 'table', 'start', 'end', 'disclosed_before'), paginate=True)
    add('industry history', '/industry/history', fields=('symbol', 'start', 'end'), paginate=True)
    return root


def _pages(client, path, query, all_pages):
    cursor = query.get('cursor')
    seen = {cursor} if cursor is not None else set()
    while True:
        payload = client.request(path, query)
        if not all_pages:
            yield payload
            return
        if isinstance(payload, list):
            next_cursor = None
        elif isinstance(payload, dict) and 'next_cursor' in payload:
            next_cursor = payload['next_cursor']
        else:
            raise invalid_response('Expected a list or an object with next_cursor for --all-pages.')
        if next_cursor is not None and (not isinstance(next_cursor, str) or next_cursor in seen):
            raise invalid_response('The API returned an invalid or repeated next_cursor.')
        yield payload
        if not next_cursor:
            return
        seen.add(next_cursor)
        query['cursor'] = next_cursor


def _json_lines(page):
    if isinstance(page, list):
        return page
    if isinstance(page, dict):
        for key in ('rows', 'items'):
            if key in page:
                if not isinstance(page[key], list):
                    raise invalid_response(f'Expected {key} to be a list for JSONL output.')
                return page[key]
        if 'next_cursor' in page:
            raise invalid_response('Expected rows in the paginated JSONL response.')
    return [page]


def _dump(obj, file):
    print(json.dumps(obj, ensure_ascii=True, allow_nan=False, separators=(',', ':')), file=file)


def _run(args):
    client = Client(os.environ.get('TSP_BASE_URL', DEFAULT_ORIGIN), os.environ.get('TSP_TOKEN'))
    options = {field: getattr(args, field) for field in args.fields if getattr(args, field) is not None}
    path = args.path.format(dataset=getattr(args, 'dataset', ''), snapshot_id=getattr(args, 'snapshot_id', ''))
    all_pages = getattr(args, 'all_pages', False)
    if args.post:
        payload = client.request(path, body=options)
        snapshot_id = payload.get('snapshot_id') if isinstance(payload, dict) else None
        if not isinstance(snapshot_id, str) or not snapshot_id.strip():
            raise invalid_response('Expected a non-empty snapshot_id from the API.')
        pages = iter((payload,))
    else:
        pages = _pages(client, path, options, all_pages)
    if getattr(args, 'format', 'json') == 'jsonl':
        for page in pages:
            for row in _json_lines(page):
                _dump(row, sys.stdout)
            sys.stdout.flush()
    else:
        _dump(list(pages) if all_pages else next(pages), sys.stdout)
        sys.stdout.flush()


def main(argv=None):
    try:
        _run(_parser().parse_args(argv))
        return 0
    except KeyboardInterrupt:
        error = CliError(130, 'INTERRUPTED', 'Interrupted.')
    except CliError as exc:
        error = exc
    except BrokenPipeError:
        # Prevent the interpreter from flushing the same broken stream at exit.
        with open(os.devnull, 'wb') as sink:
            os.dup2(sink.fileno(), sys.stdout.fileno())
        error = CliError(7, 'OUTPUT', 'Cannot write output: pipe closed.')
    except OSError:
        error = CliError(7, 'OUTPUT', 'Cannot write output.')
    _dump({'error': error.detail}, sys.stderr)
    return error.exit_code
